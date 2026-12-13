import { readDirectorProductionClipAuthorizations, readProductionClipReservation, type DirectorClipAdmissionAuthorization } from "@/lib/director/execution-budget";
import { readDirectorMotionTestProposal, assertDirectorMotionTestSnapshot, type DirectorMotionSeedChoice, type DirectorMotionTestProposal } from "@/lib/director/motion-render-proposal";
import { unusedShotInputs } from "@/lib/projects/shot-input-lane-fit";
import { referenceSheetCastDrift } from "@/lib/projects/shot-reference-sheet-plan";
import "server-only";
import { activeRenderJobPhase } from "@/lib/projects/render-job-lifecycle";
import { motionPromptRefusal } from "@/lib/projects/motion-prompt-policy";
import {
  isLtxPackageId,
  LTX_PACKAGE_ID,
  LTX_CINEMAGRAPH_PACKAGE_ID,
  ltxPackageHardwareRefusal,
  ltxPackageUsesReferenceSheet,
  ltxPackageUsesReferenceOnly,
  ltxPackageLane,
  ltxPackageRetirementReason,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { resolveRunLtxPackageId } from "@/lib/projects/ltx-run-package";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { LTX25_CINEMAGRAPH_TRIGGER } from "@/lib/comfy/ltx25-i2v-cinemagraph-package";
import { frozenSheetPrompt } from "@/lib/projects/ingredients-plan";
import { randomUUID } from "node:crypto";
import {
  cancelPrompt,
  getRawHistory,
  getRenderStatus,
  isComfyPromptSubmissionAmbiguousError,
  observePromptForSafeStop,
  ComfyPromptSubmissionAmbiguousError,
  type PromptStopObservation,
} from "@/lib/comfy/client";
import {
  stableJsonSha256,
  type TemplateParityReceipt,
} from "@/lib/comfy/template-parity";
import {
  type LtxI2vHistoryParityResult,
} from "@/lib/comfy/ltx-i2v-accepted-history-parity";
import { acceptedLtxModelManifestForVerification } from "@/lib/receipts/ltx-accepted-packages";
import {
  assertWorkflowModelDependencyVerificationMatchesManifest,
  type WorkflowModelDependencyVerification,
} from "@/lib/comfy/workflow-model-dependencies";
import { verifyAcceptedLtxI2vHistoryParity } from "@/lib/comfy/ltx-i2v-accepted-history-parity";
import { probeClipSeconds } from "@/lib/comfy/ffmpeg";
import { promoteToInput, removeInputFile } from "@/lib/comfy/comfy-io";
import { releaseLtxSlot, renewLtxSlot } from "@/lib/comfy/ltx-lock";
import { prepareJourneyReference } from "@/lib/continuity/handoff-server";
import { journeyPredecessor, journeySuccessor, landingStillOpeningChange, shouldUseJourneyHandoff } from "@/lib/continuity/plan";
import {
  composeShotPrompt,
  shotCastCharacterIds,
} from "@/lib/projects/prompt";
import { resolveMotionEngine, ltx25Frames, ltx25TakeSeconds } from "@/lib/comfy/ltx-timing";
import { ltxAudioSliceRefusal, shotSongSlice } from "@/lib/projects/project-song";
import { voiceLineTimingRefusal, voiceLineWithRun } from "@/lib/projects/voice-line";
import { composeVoiceLineTrack, shotTakeSeconds, voiceLineSeconds } from "@/lib/projects/voice-line-server";
import { getVoice } from "@/lib/projects/voice-store";
import {
  AUDIO_SEPARATION_ORPHAN_ERROR,
  activateLtxReferenceJob,
  bootWorkerGeneration,
  claimNextGpuJob,
  createRenderStageJob,
  currentWorkerGeneration,
  workerInstance,
  failLtxReferenceJobAdmission,
  getJob,
  heartbeatJob,
  listAdmittingLtxReferenceJobs,
  listActiveGpuJobs,
  mergeJobResultStrict,
  ownsActiveJobLease,
  recordLtxReferenceShotClaim,
  stopLtxReferenceJobAdmission,
  updateJob,
  updateJobStrict,
  type JobRecord,
  type JobWriteFence,
  type StrictJobWriteFence,
} from "@/lib/projects/gpu-job-store";
import {
  reconcileWorkflowPackageAdmissions,
  runWorkflowPackageJob,
} from "@/lib/projects/workflow-package-job-server";
import {
  createWorkflowExecutionMemorySession, referenceExecutionMemorySettlement, referenceExecutionMemoryWorkload,
  type WorkflowExecutionMemorySession,
} from "@/lib/projects/workflow-execution-memory-server";
import { runSceneBuilderAnalysisJob } from "@/lib/projects/scene-builder-analysis-worker";
import { runSceneBuilderShotPlanJob } from "@/lib/projects/scene-builder-shot-plan-worker";
import { runTrainingJob } from "@/lib/training/training-job-server";
import { runForensicAnalysisJob } from "@/lib/forensics/execution-server";
import { RESEARCH_GPU_JOB_RUNNERS } from "@/lib/research/server-extensions";
import { runRiemannTaskJob } from "@/lib/riemann/execution-server";
import { reconcileWorkflowPackageRunInputs } from "@/lib/projects/workflow-package-run-inputs";
import { logActivity } from "@/lib/projects/activity";
import {
  comfyMemoryPolicyEvidence,
  comfyMemoryPolicyRefusalEvidence,
  freeIfHeavyResident,
  reclaimHeldPool,
  reclaimIdlePoolAtOomEdge,
  residentEngine,
  settleIdleComfyMemoryPolicy,
  vramClaimable,
  type PreparedEngine,
} from "@/lib/projects/model-residency";
import {
  GPU_WORKER_NAME,
  reserveHeavyGpuForWorker,
  type HeavyGpuLease,
} from "@/lib/projects/gpu-busy";
import { inspectComfyQueueSafety } from "@/lib/projects/comfy-queue-safety";
import { emitTrace, ensureTraceComfyBridge } from "@/lib/trace/runtime";
import { ensureLabFlightRecorder } from "@/lib/lab/lab-flight-recorder-server";
import { settleFlightSeals } from "@/lib/lab/lab-flight-seal-server";
import { createGpuWorkerHost, gpuWorkerHostState, type GpuWorkerHost } from "@/lib/projects/gpu-worker-host";
import {
  recordExecutedRenderWorkflow,
  recordRenderAttemptSnapshot,
  telemetryDeadLetter,
} from "@/lib/qa/intelligence";
import {
  markRenderFailedServer,
  isVideoRef,
  pollPromptToTerminal,
  type AcceptedAbsenceVerdict,
  type ServerPollResult,
  type StopConfirmationResult,
} from "@/lib/projects/render-poll-server";
import {
  acceptedPromptAbsenceAfter,
  acceptedPromptLostReason,
  lostRenderMemoryAdvice,
  parseAcceptedPromptAbsence,
} from "@/lib/projects/accepted-prompt-absence";
import { peekHostMemoryWatch, type HostMemoryWatchRecord } from "@/lib/comfy/host-memory-watch";
import {
  RenderStageError,
  RenderWorkerDetachedError,
  queueRenderStage,
  renderStageErrorMessage,
  type RenderStageName,
} from "@/lib/projects/render-stage-server";
import { beginStage } from "@/lib/projects/render-result";
import {
  commitLtxReferenceEnqueueClaim,
  commitOwnedRenderPatch,
  commitRenderEnqueueClaim,
  getProject,
} from "@/lib/projects/store";
import {
  adoptVerifiedLtxReferenceClip,
  failOwnedLtxReferenceClip,
} from "@/lib/projects/ltx-reference-shot-server";
import { decideReferenceRecovery } from "@/lib/projects/reference-render-recovery";
import {
  crossedReferenceSubmissionBoundary,
  referenceStopPromptId,
} from "@/lib/projects/reference-render-stop";
import {
  assertRecoveryRenderLane,
  decideRecoveryRenderLane,
  type LtxReferenceGraphContract,
} from "@/lib/projects/ltx-recovery-lane";
import { badRef, validateShotPatch } from "@/lib/projects/validate";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
import { resolvePromptAuthorshipEvidence } from "@/lib/projects/prompt-authorship-evidence-server";
import {
  createServerOwnedLtxReferenceChaosIntent,
  ltxReferenceExperimentMatchesReceiptBaseline,
  type LtxReferenceQueueIntentEvidence,
  type ServerOwnedLtxReferenceCurrentRun,
} from "@/lib/projects/run-evidence";
import type { ComfyRef, RenderLane, RenderStatus } from "@/lib/projects/types";
import {
  createLtxReferenceJobSnapshot,
  ltxReferenceSnapshotDivergence,
  parseLtxReferenceJobSnapshot,
  resolvedLtxMotionPrompt,
  type LtxReferenceJobSnapshot,
  type LtxReferenceJobSnapshotV3,
  type LtxReferenceAudioSlice,
  type LtxReferenceBridgeEndSource,
} from "@/lib/projects/ltx-reference-snapshot";
import {
  freezeLtxMsrInputs,
  assertLtxReferenceArtifactIdentity,
  assertLtxReferenceStartFrameShape,
  LtxReferenceArtifactIntegrityError,
  LtxReferenceStartFrameShapeError,
} from "@/lib/projects/ltx-reference-source-server";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import sharp from "sharp";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { LTX_RENDER_BUDGETS, ltxRenderSizeRefusal, resolveLtxRenderBudget } from "@/lib/projects/ltx-render-budget";
import type { Project, Shot } from "@/lib/projects/types";
import { MAINTENANCE_IN_PROGRESS } from "@/lib/projects/maintenance-lock";
import { motionSeedOf } from "@/lib/projects/shot-seeds";
import {
  GENERATION_EVIDENCE_EPOCH,
  recordLtxReferenceExecutedGraph,
  recordLtxReferenceExecutionFailure,
  recordLtxReferenceInputIntegrityFailure,
  recordLtxReferenceOutput,
  recordLtxReferenceOutputFailure,
  recordLtxReferenceSemanticMeasurementsRequested,
  recordLtxReferenceSubmittedGraph,
  readLtxReferenceInputIntegrityFailure,
  readLtxReferenceReceiptBaseline,
  readLtxReferenceSettlementCheckpoint,
  readLtxReferenceSubmissionReplayCheckpoint,
} from "@/lib/receipts/ltx-reference";
import { ensureLtxReferenceSemanticMeasurementWorker } from "@/lib/receipts/ltx-reference-measurement-server";
import {
  PUBLIC_ALPHA_LEGACY_MOTION_ENABLED,
  PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
  UNPACKAGED_GENERATION_ENABLED,
  UNPACKAGED_GENERATION_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";
import { ltxPackageUsesMsrReferences, ltxPackageBindsEndImage, ltxPackageBindsAudio, ltxPackageBindsAdapter } from "@/lib/comfy/ltx-package-selection";
import { filmShotAdapterLine, filmShotRecordedAdapter } from "@/lib/projects/film-adapter-lane";
import { filmRecordedAdapterRefusal } from "@/lib/projects/film-adapter-lane-server";
import { readAdapter } from "@/lib/adapters/adapter-store";
import { adapterLoraName, promptCarriesTrigger } from "@/lib/adapters/adapter-registry";
import { LTX25_SHOT_ADAPTER_ENGINE_FAMILY, LTX25_SHOT_ADAPTER_ROLE } from "@/lib/comfy/ltx25-i2v-two-stage-adapter-package";
import type { LtxReferenceAdapterEvidence } from "@/lib/projects/run-evidence";

/* One name, read by gpu-busy too: an idle return whose generation this has moved past is reclaimable. */
const WORKER_NAME = GPU_WORKER_NAME;
const LEASE_MS = 30_000;
const HEARTBEAT_MS = 5_000;
const CLEANUP_LEASE_MS = 2 * 60_000;
const LTX_REFERENCE_TEMPLATE_ID = "ltx-i2v-reference";
/** `evidence.status` of an executed-graph failure receipt for a prompt ComfyUI lost. */
const REFERENCE_EXECUTION_LOST_STATUS = "execution-lost";
const HISTORY_RETRIES = 5;
const HISTORY_RETRY_MS = 350;

const moduleOwner = randomUUID();
/*
 * `moduleGeneration` and `running` lived here until 2026-09-01 (#83). Each
 * module copy had its own, so after a hot reload the old copy was inert and an
 * enqueue that reached it left the job queued with no worker -- a silent
 * stall. The state is process-wide now, on the host below; see
 * `lib/projects/gpu-worker-host.ts` for the protocol and the traces.
 */

function now(): string {
  return new Date().toISOString();
}

function isReferenceRenderJob(job: JobRecord): boolean {
  return (
    job.kind === "render-stage"
    && job.stage === "clip"
    && job.payload.lane === "ltx-template-reference"
  );
}

function inputImageNameToRef(imageName: string): ComfyRef {
  const parts = imageName.split("/").filter(Boolean);
  return {
    filename: parts.pop() ?? imageName,
    subfolder: parts.join("/"),
    type: "input",
  };
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function referenceParityPreparation(job: JobRecord | null): {
  status: string;
  preparedAt: string | null;
  receipt: unknown;
} | null {
  const parity = objectValue(job?.result.templateParity);
  if (typeof parity?.status !== "string" || !Object.hasOwn(parity, "receipt")) return null;
  return {
    status: parity.status,
    preparedAt: typeof parity.preparedAt === "string" ? parity.preparedAt : null,
    receipt: parity.receipt,
  };
}

function referenceModelVerification(
  job: JobRecord | null,
): WorkflowModelDependencyVerification | null {
  const parity = objectValue(job?.result.templateParity);
  if (!Object.hasOwn(parity ?? {}, "modelVerification")) return null;
  try {
    // Resolve which pinned manifest this verification claims, then validate
    // against it. Was hardcoded to 2.3, so a 2.5 Run's verification could never
    // match and the whole render was rejected. An adapter lane's Run claims its
    // COMPOSED manifest (the pinned rows plus its adapter's), rebuilt from the
    // verification's own rows and accepted only in that exact shape.
    const pinned = acceptedLtxModelManifestForVerification(parity?.modelVerification);
    if (!pinned) return null;
    return assertWorkflowModelDependencyVerificationMatchesManifest(
      parity?.modelVerification,
      pinned,
    );
  } catch {
    return null;
  }
}

interface DurableReferenceCandidate {
  templateId: typeof LTX_REFERENCE_TEMPLATE_ID;
  graphSha256: string;
  graph: Record<string, unknown>;
}

/**
 * The package a settling Run was admitted against.
 *
 * Taken from the Run's own durable evidence — `workflowPackage.artifactId` is
 * written at admission from `resolveLtxPackageId` over the shot/project state,
 * so settlement reaches the same answer the compiler did without re-resolving
 * live state a producer may have edited mid-flight.
 *
 * Falls back to the sovereign id only for snapshots predating the pinned-package
 * lane, where `ltx25-i2v` is the only package that could have rendered them.
 */
function settlementPackageId(snapshot: LtxReferenceJobSnapshot): LtxPackageId {
  // V2 snapshots predate `intent` entirely, which is exactly the legacy case the
  // fallback covers — they could only have been rendered by the sovereign lane.
  const admitted = "intent" in snapshot
    ? snapshot.intent?.runEvidence?.currentInputs?.workflowPackage?.artifactId
    : undefined;
  return isLtxPackageId(admitted) ? admitted : LTX_PACKAGE_ID;
}

function referenceSnapshot(job: JobRecord | null): LtxReferenceJobSnapshot | null {
  return job
    ? parseLtxReferenceJobSnapshot(job.payload.referenceSnapshot, {
        expectedRunId: job.id,
      })
    : null;
}

function referenceCandidate(job: JobRecord | null): DurableReferenceCandidate | null {
  const candidate = objectValue(job?.result.referenceCandidate);
  const graph = objectValue(candidate?.graph);
  let actualGraphSha256: string | null = null;
  try {
    actualGraphSha256 = graph ? stableJsonSha256(graph) : null;
  } catch {
    return null;
  }
  if (
    candidate?.templateId !== LTX_REFERENCE_TEMPLATE_ID
    || typeof candidate.graphSha256 !== "string"
    || !graph
    || actualGraphSha256 !== candidate.graphSha256
  ) {
    return null;
  }
  return {
    templateId: LTX_REFERENCE_TEMPLATE_ID,
    graphSha256: candidate.graphSha256,
    graph,
  };
}

function assertLtxReferenceExperimentBaselineCurrent(
  evidence: LtxReferenceQueueIntentEvidence,
): void {
  if (evidence.runDiscipline.kind !== "experiment") return;
  const discipline = evidence.runDiscipline;
  const persistedBaseline = discipline.baseline;
  if (persistedBaseline === null) return;
  const baseline = readLtxReferenceReceiptBaseline({
    runId: persistedBaseline.receipt.runId,
    name: persistedBaseline.name,
  });
  if (!ltxReferenceExperimentMatchesReceiptBaseline(evidence, baseline)) {
    throw new Error(
      "The LTX Experiment baseline no longer matches its receipt authority.",
    );
  }
}

async function assertReferenceSnapshotCurrent(job: JobRecord): Promise<LtxReferenceJobSnapshot> {
  const snapshot = referenceSnapshot(job);
  const promptError = validatePromptText(snapshot?.rawPrompt, "executable");
  if (!snapshot || promptError || !job.shotId) {
    throw new Error("The LTX reference job has no valid durable input snapshot.");
  }
  const project = await getProject(job.projectId);
  const shot = project?.shots.find((candidate) => candidate.id === job.shotId);
  if (!project || !shot) {
    throw new Error("The queued LTX reference project or shot no longer exists.");
  }
  const priorIntegrityFailure = readLtxReferenceInputIntegrityFailure(job.id);
  if (priorIntegrityFailure) {
    throw new Error(
      `The frozen LTX input previously failed integrity and this Run cannot resume: ${priorIntegrityFailure}`,
    );
  }
  const divergence = ltxReferenceSnapshotDivergence(snapshot, project, shot);
  if (divergence.length > 0) {
    throw new Error(
      `The queued LTX reference inputs changed: ${divergence.join(", ")}. Queue a fresh Run.`,
    );
  }
  if (snapshot.version === 3) {
    assertLtxReferenceExperimentBaselineCurrent(snapshot.intent.runEvidence);
  }
  await assertLtxReferenceArtifactIdentity(
    snapshot,
    snapshot.frozenKeyframe,
    "The frozen LTX input keyframe",
  );
  return snapshot;
}

async function readTerminalHistory(promptId: string): Promise<Record<string, unknown> | null> {
  let latest: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt < HISTORY_RETRIES; attempt += 1) {
    latest = await getRawHistory(promptId, 3_000);
    if (latest && Object.hasOwn(latest, promptId)) return latest;
    if (attempt < HISTORY_RETRIES - 1) {
      await new Promise((resolve) => setTimeout(resolve, HISTORY_RETRY_MS));
    }
  }
  return latest;
}

export interface ReferenceStopDependencies {
  cancelPrompt(promptId: string): Promise<void>;
  observePrompt(promptId: string): Promise<PromptStopObservation>;
  freeIfHeavyResident(): Promise<void>;
  waitForConfirmation(ms: number): Promise<void>;
}

const REFERENCE_STOP_DEPENDENCIES: ReferenceStopDependencies = {
  cancelPrompt,
  observePrompt: observePromptForSafeStop,
  freeIfHeavyResident,
  waitForConfirmation: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface ReferenceSettlementDependencies {
  readTerminalHistory(promptId: string): Promise<Record<string, unknown> | null>;
  probeClipSeconds(output: ComfyRef): Promise<number>;
  freeIfHeavyResident(): Promise<void>;
  wakeSemanticMeasurements(): void;
  /*
   * The lost-prompt count (`referenceAcceptedPromptAbsence`) reads ComfyUI
   * through the SAME four-state observer and the same confirming second read
   * the stop path uses (`confirmAbsentObservation`), stamps each absent read
   * with `now`, writes its receipt through `recordExecutionFailure`, and
   * quotes the Run's memory from `hostMemoryWatch` when it settles one lost.
   */
  observePrompt(promptId: string): Promise<PromptStopObservation>;
  waitForConfirmation(ms: number): Promise<void>;
  now(): Date;
  recordExecutionFailure(input: { runId: string; promptId: string; evidence: unknown }): void;
  hostMemoryWatch(promptId: string): Pick<HostMemoryWatchRecord, "preSubmitMemAvailableMb" | "minMemAvailableMb"> | null;
}

const REFERENCE_SETTLEMENT_DEPENDENCIES: ReferenceSettlementDependencies = {
  readTerminalHistory,
  probeClipSeconds,
  freeIfHeavyResident,
  wakeSemanticMeasurements: () => undefined,
  observePrompt: REFERENCE_STOP_DEPENDENCIES.observePrompt,
  waitForConfirmation: REFERENCE_STOP_DEPENDENCIES.waitForConfirmation,
  now: () => new Date(),
  recordExecutionFailure: recordLtxReferenceExecutionFailure,
  hostMemoryWatch: peekHostMemoryWatch,
};

function sameReference(left: ComfyRef | null | undefined, right: ComfyRef): boolean {
  return !!left
    && left.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type;
}

function jobResultReference(value: unknown): ComfyRef | null {
  const object = objectValue(value);
  if (
    typeof object?.filename !== "string"
    || typeof object.subfolder !== "string"
    || typeof object.type !== "string"
  ) return null;
  const ref: ComfyRef = {
    filename: object.filename,
    subfolder: object.subfolder,
    type: object.type,
  };
  return badRef(ref) ? null : ref;
}

/** The message of a probe that did not finish (MediaProbeIncompleteError, matched by code), else null. */
function unfinishedProbe(error: unknown): string | null {
  return error instanceof Error && (error as Error & { code?: unknown }).code === "media-probe-incomplete" ? error.message : null;
}

function holdReferenceSettlement(
  job: JobRecord,
  message: string,
  fence: StrictJobWriteFence,
): void {
  mergeJobResultStrict(
    job.id,
    {
      settlementHold: {
        status: "integrity-hold",
        message,
      },
    },
    fence,
  );
}

function parityEvidence(
  result: LtxI2vHistoryParityResult,
  preparedAt: string | null,
): Record<string, unknown> {
  return {
    status: result.status,
    ok: result.ok,
    promptId: result.promptId,
    preparedAt,
    checkedAt: result.checkedAt,
    message: result.message,
    hashes: result.hashes,
    ...(result.path ? { path: result.path } : {}),
    ...(result.preparedReceipt ? { receipt: result.preparedReceipt } : {}),
  };
}

function persistPreparedReferenceParity(
  job: JobRecord,
  candidate: {
    receipt: TemplateParityReceipt;
    workflow: Record<string, unknown>;
  },
  fence: StrictJobWriteFence,
): void {
  const graphSha256 = stableJsonSha256(candidate.workflow);
  if (graphSha256 !== candidate.receipt.submittedGraphSha256) {
    throw new Error("The LTX reference candidate graph disagrees with its compilation receipt.");
  }
  const preparedAt = now();
  const updated = mergeJobResultStrict(
    job.id,
    {
      templateParity: {
        status: "prepared",
        ok: false,
        promptId: job.id,
        preparedAt,
        receipt: candidate.receipt,
      },
      referenceCandidate: {
        templateId: LTX_REFERENCE_TEMPLATE_ID,
        graphSha256,
        graph: candidate.workflow,
      },
    },
    fence,
  );
  const persisted = referenceParityPreparation(updated);
  if (
    !persisted
    || persisted.status !== "prepared"
    || persisted.preparedAt !== preparedAt
    || stableJsonSha256(persisted.receipt) !== stableJsonSha256(candidate.receipt)
    || referenceCandidate(updated)?.graphSha256 !== graphSha256
  ) {
    throw new Error(
      "Could not durably persist the LTX reference compilation receipt before queueing.",
    );
  }
}

export function persistAcceptedReferenceSubmission(
  job: JobRecord,
  promptId: string,
  fence: StrictJobWriteFence,
): void {
  const current = getJob(job.id);
  if (!promptId.trim()) {
    throw new Error("ComfyUI accepted the guarded LTX graph without a usable prompt id.");
  }
  if (current?.promptId && current.promptId !== promptId) {
    throw new Error(
      `The guarded LTX Run is already bound to prompt ${current.promptId}; received ${promptId}.`,
    );
  }
  const candidate = referenceCandidate(current);
  const snapshot = referenceSnapshot(current);
  if (!snapshot) {
    throw new Error("The guarded LTX Run lost its durable input snapshot.");
  }
  const replay = readLtxReferenceSubmissionReplayCheckpoint(
    job.id,
    promptId,
    snapshot,
  );
  const checkpoint = replay.state === "accepted" ? replay.settlement : null;
  const modelVerification = referenceModelVerification(current)
    ?? checkpoint?.modelVerification
    ?? null;
  const parity = objectValue(current?.result.templateParity)
    ?? (checkpoint
      ? { status: "submitted", receipt: checkpoint.preparedReceipt }
      : null);
  if (!parity || (!candidate && !checkpoint)) {
    throw new Error("The durable LTX candidate disappeared before its accepted graph was recorded.");
  }
  if (checkpoint) {
    if (checkpoint.acceptedGraphSha256 !== checkpoint.preparedReceipt.submittedGraphSha256) {
      throw new Error("The accepted LTX receipt conflicts with its prepared graph.");
    }
    if (candidate && candidate.graphSha256 !== checkpoint.acceptedGraphSha256) {
      throw new Error("The durable LTX candidate conflicts with the accepted receipt graph.");
    }
  } else if (candidate) {
    if (!modelVerification) {
      throw new Error(
        "The guarded LTX Run lost its exact pre-submission model verification.",
      );
    }
    recordLtxReferenceSubmittedGraph({
      runId: job.id,
      promptId,
      workflow: candidate.graph,
      modelVerification,
    });
  } else {
    throw new Error("The accepted LTX receipt disappeared during replay.");
  }
  const updated = mergeJobResultStrict(
    job.id,
    {
      templateParity: {
        ...parity,
        status: "submitted",
        promptId,
      },
      submissionReceiptPending: null,
    },
    fence,
  );
  if (!updated) {
    throw new Error("The LTX reference worker lost ownership after submission acceptance.");
  }
}

function persistSubmittingReferenceParity(
  job: JobRecord,
  modelVerification: WorkflowModelDependencyVerification,
  fence: StrictJobWriteFence,
): void {
  const current = getJob(job.id);
  const preparation = referenceParityPreparation(current);
  const parity = objectValue(current?.result.templateParity);
  if (!preparation || !parity) {
    throw new Error("The LTX reference compilation receipt disappeared before submission.");
  }
  /* A pinned manifest by its hash, or an adapter lane's composed one in its only accepted shape. */
  const pinnedManifest = acceptedLtxModelManifestForVerification(modelVerification);
  if (!pinnedManifest) {
    throw new Error(
      "The LTX Run cites a model dependency manifest that no registered package pins.",
    );
  }
  const exactModelVerification =
    assertWorkflowModelDependencyVerificationMatchesManifest(
      modelVerification,
      pinnedManifest,
    );
  const submittingAt = now();
  const updated = mergeJobResultStrict(
    job.id,
    {
      templateParity: {
        ...parity,
        status: "submitting",
        submittingAt,
        modelVerification: exactModelVerification,
      },
    },
    fence,
  );
  const persisted = referenceParityPreparation(updated);
  const persistedModelVerification = referenceModelVerification(updated);
  if (
    !persisted
    || persisted.status !== "submitting"
    || !persistedModelVerification
    || stableJsonSha256(persistedModelVerification)
      !== stableJsonSha256(exactModelVerification)
  ) {
    throw new Error("The LTX reference worker lost ownership before submission.");
  }
}

/**
 * Preserve an attempted deterministic `/prompt` submission whose response was
 * lost. No accepted prompt id is fabricated: the next lease owner sees the
 * existing `submitting` evidence and probes the job UUID in queue/history.
 */
export function preserveAmbiguousReferenceSubmission(
  job: JobRecord,
  error: ComfyPromptSubmissionAmbiguousError,
  fence: StrictJobWriteFence,
): boolean {
  return preserveReferenceSubmissionAmbiguity(
    job,
    {
      source: "transport",
      expectedPromptId: error.expectedPromptId ?? job.id,
      message: error.message,
    },
    fence,
  );
}

function preserveReferenceSubmissionAmbiguity(
  job: JobRecord,
  evidence: {
    source: "transport" | "deterministic-probe";
    expectedPromptId: string;
    message: string;
  },
  fence: StrictJobWriteFence,
): boolean {
  if (!isReferenceRenderJob(job)) return false;
  return mergeJobResultStrict(
    job.id,
    {
      submissionAmbiguous: {
        status: "probe-required",
        ...evidence,
      },
    },
    fence,
  ) !== null;
}

/** Keep a still-unknown deterministic probe nonterminal and non-destructive. */
export function preserveUnknownReferenceSubmissionProbe(
  job: JobRecord,
  message: string,
  fence: StrictJobWriteFence,
): boolean {
  return preserveReferenceSubmissionAmbiguity(
    job,
    {
      source: "deterministic-probe",
      expectedPromptId: job.id,
      message,
    },
    fence,
  );
}

async function failReferenceRender(
  job: JobRecord,
  message: string,
  resultPatch: Record<string, unknown>,
  fence: StrictJobWriteFence,
  terminalStatus: "failed" | "stopped" = "failed",
  releaseResidency: () => Promise<void> = freeIfHeavyResident,
): Promise<boolean> {
  // Persist the forensic reason before touching db.json. A stale worker that
  // cannot prove its live lease detaches without mutating the shot or VRAM.
  if (!mergeJobResultStrict(job.id, resultPatch, fence)) return false;
  if (!ownsActiveJobLease(job.id, fence)) return false;

  const release = await failOwnedLtxReferenceClip({
    projectId: job.projectId,
    shotId: job.shotId!,
    expectedJobId: job.id,
    error: message,
  });
  if (!ownsActiveJobLease(job.id, fence)) return false;

  // Applied/already-applied means the shot is released. A stale result is also
  // safe only when the shot was deleted or a different/null owner superseded
  // this job; if it still names us in an unexpected state, leave the job active
  // for recovery rather than creating a terminal-job/queued-shot wedge.
  const released =
    release.outcome !== "stale"
    || !release.shot
    || release.shot.promptId !== job.id;
  if (!released) return false;

  // Keep the durable GPU mutex active until ComfyUI has finished unloading.
  // Terminalizing first would admit a successor that this `/free` could evict.
  await releaseResidency();
  if (!ownsActiveJobLease(job.id, fence)) return false;
  const terminal = updateJobStrict(
    job.id,
    {
      status: terminalStatus,
      lastError: message,
      finishedAt: now(),
    },
    fence,
  );
  if (!terminal) return false;
  return true;
}

export type ReferenceStopDisposition =
  | "not-requested"
  | "continue"
  | "held"
  | "stopped";

function stopConfirmationError(
  promptId: string,
  detail: string,
): StopConfirmationResult {
  return {
    state: "indeterminate",
    error: `Could not safely stop ComfyUI prompt ${promptId}: ${detail}`,
  };
}

/** One four-state read; a throw is `indeterminate`, never absence. */
async function observePromptOnce(
  observe: (promptId: string) => Promise<PromptStopObservation>,
  promptId: string,
): Promise<PromptStopObservation> {
  try {
    return await observe(promptId);
  } catch (error) {
    return { state: "indeterminate", error: renderStageErrorMessage(error) };
  }
}

/**
 * THE ONE CONFIRMING SECOND READ in this worker, for the reference stop, the
 * ordinary stop and the reference lane's lost-prompt count alike.
 *
 * ComfyUI removes a finishing/interrupted prompt from /queue just before its
 * /history entry can become visible on older builds, so one empty queue+history
 * read may be that handoff, not proof of absence. An `absent` first read is
 * therefore read again after 500 ms, and whatever that second read says is the
 * answer; any other first read is returned as it is. Null means the worker lost
 * its lease while it waited, and the caller must say nothing about the prompt.
 */
async function confirmAbsentObservation(
  promptId: string,
  first: PromptStopObservation,
  dependencies: Pick<ReferenceStopDependencies, "observePrompt" | "waitForConfirmation">,
  stillOwned: () => boolean,
): Promise<PromptStopObservation | null> {
  if (first.state !== "absent") return first;
  await dependencies.waitForConfirmation(500);
  if (!stillOwned()) return null;
  return observePromptOnce(dependencies.observePrompt, promptId);
}

/**
 * Cancel, then independently observe queue + history. A cancellation request is
 * never itself proof that ComfyUI stopped the prompt. This function also fences
 * the prompt identity so a stale worker cannot interrupt a successor's render.
 */
export async function confirmReferencePromptStop(
  job: JobRecord,
  promptId: string,
  fence: StrictJobWriteFence,
  dependencyOverrides: Partial<ReferenceStopDependencies> = {},
): Promise<StopConfirmationResult> {
  const dependencies = {
    ...REFERENCE_STOP_DEPENDENCIES,
    ...dependencyOverrides,
  };
  const current = getJob(job.id);
  if (!current || !ownsActiveJobLease(job.id, fence) || !current.stopRequested) {
    return stopConfirmationError(promptId, "the worker no longer owns the stopped Run");
  }
  const expectedPromptId = referenceStopPromptId(current);
  if (!expectedPromptId || expectedPromptId !== promptId) {
    return stopConfirmationError(
      promptId,
      `durable prompt identity is ${expectedPromptId ?? "unknown"}`,
    );
  }
  if (!mergeJobResultStrict(
    job.id,
    {
      stopConfirmation: {
        status: "cancellation-requested",
        promptId,
      },
    },
    fence,
  )) {
    return stopConfirmationError(promptId, "the worker lost its lease before cancellation");
  }

  let cancellationError: string | null = null;
  try {
    await dependencies.cancelPrompt(promptId);
  } catch (error) {
    cancellationError = renderStageErrorMessage(error);
  }

  let observation = await observePromptOnce(dependencies.observePrompt, promptId);
  const preparation = referenceParityPreparation(current);
  const acceptedSubmission =
    current.promptId === promptId || preparation?.status === "submitted";
  if (observation.state === "absent" && !acceptedSubmission) {
    const detail =
      "the deterministic POST is still submission-ambiguous; absence cannot prove the request will not be accepted later";
    mergeJobResultStrict(
      job.id,
      {
        stopConfirmation: {
          status: "indeterminate",
          promptId,
          error: detail,
          ...(cancellationError ? { cancellationError } : {}),
        },
      },
      fence,
    );
    return stopConfirmationError(promptId, detail);
  }
  // One empty queue+history read may be a handoff race, not proof of absence:
  // a second independent empty observation after a delay is required before
  // releasing the shot or resident model (`confirmAbsentObservation`).
  const confirmed = await confirmAbsentObservation(
    promptId,
    observation,
    dependencies,
    () => ownsActiveJobLease(job.id, fence),
  );
  if (!confirmed) {
    return stopConfirmationError(promptId, "the worker lost its lease during absence confirmation");
  }
  observation = confirmed;
  if (!ownsActiveJobLease(job.id, fence)) {
    return stopConfirmationError(promptId, "the worker lost its lease during confirmation");
  }

  const cancellation = cancellationError ? { cancellationError } : {};
  if (observation.state === "absent") {
    if (!mergeJobResultStrict(
      job.id,
      {
        stopConfirmation: {
          status: "confirmed-absent",
          promptId,
          ...cancellation,
        },
      },
      fence,
    )) {
      return stopConfirmationError(promptId, "the worker lost its lease after confirmation");
    }
    return { state: "confirmed" };
  }
  if (observation.state === "terminal") {
    mergeJobResultStrict(
      job.id,
      {
        stopConfirmation: {
          status: "terminal-observed",
          promptId,
          phase: observation.status.phase,
          ...cancellation,
        },
      },
      fence,
    );
    // Settlement, rather than the stop path, decides how a completed or failed
    // accepted prompt affects the shot. In particular, a completed clip is not
    // relabelled as stopped merely because the click raced its final frame.
    return { state: "continue" };
  }
  if (observation.state === "active") {
    mergeJobResultStrict(
      job.id,
      {
        stopConfirmation: {
          status: "prompt-active",
          promptId,
          phase: observation.phase,
          ...cancellation,
        },
      },
      fence,
    );
    return { state: "continue" };
  }

  const error = cancellationError
    ? `${observation.error} Cancellation also reported: ${cancellationError}`
    : observation.error;
  mergeJobResultStrict(
    job.id,
    {
      stopConfirmation: {
        status: "indeterminate",
        promptId,
        error,
      },
    },
    fence,
  );
  return stopConfirmationError(promptId, error);
}

/**
 * One segment of a historical `render-chain` job's stored state.
 *
 * No new chain job can be created — the worker that submitted them was deleted
 * with the WAN templates (2026-08-18), and `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED`
 * had already closed admission before that. This reader stays because a chain
 * record that predates the purge must still be stoppable and reconcilable: it
 * may hold a prompt id ComfyUI is aware of, and the stop path has to know that
 * to avoid orphaning it.
 */
interface ChainSegmentState {
  index?: number;
  promptId?: string;
  submission?: "submitting" | "accepted" | "ambiguous";
  output?: ComfyRef;
  done?: boolean;
}

function chainSegmentStates(job: JobRecord): ChainSegmentState[] {
  const raw = job.result.segments;
  return Array.isArray(raw) ? (raw as ChainSegmentState[]) : [];
}

/**
 * Safe stop gate for every non-reference worker prompt (single and chain).
 * Cancellation is a request; only two queue+history absences prove it safe to
 * terminalize, release the shot, free residency, and relinquish the GPU slot.
 */
async function confirmWorkerPromptStop(
  job: JobRecord,
  promptId: string,
  fence: StrictJobWriteFence,
): Promise<StopConfirmationResult> {
  const current = getJob(job.id);
  const isDurablePrompt =
    current?.kind === "render-chain"
      ? chainSegmentStates(current).some((state) => state.promptId === promptId)
      : current?.promptId === promptId;
  const chainSubmission = current?.kind === "render-chain"
    ? chainSegmentStates(current).find((state) => state.promptId === promptId)?.submission
    : undefined;
  const ordinary = current?.kind === "render-stage" ? ordinarySubmission(current) : null;
  const submissionAccepted = current?.kind === "render-chain"
    ? chainSubmission === undefined || chainSubmission === "accepted"
    : !ordinary || ordinary.phase === "accepted";
  if (
    !current ||
    !ownsActiveJobLease(job.id, fence) ||
    !current.stopRequested ||
    !isDurablePrompt
  ) {
    return stopConfirmationError(
      promptId,
      "the current worker lease no longer owns this durable prompt",
    );
  }

  try {
    await cancelPrompt(promptId);
  } catch {
    // Observation below is authority; cancellation transport is not.
  }
  const first = await observePromptOnce(REFERENCE_STOP_DEPENDENCIES.observePrompt, promptId);
  if (first.state === "absent" && !submissionAccepted) {
    return stopConfirmationError(
      promptId,
      "the deterministic POST is still submission-ambiguous; absence cannot prove it will not be accepted later",
    );
  }
  const observation = await confirmAbsentObservation(
    promptId,
    first,
    REFERENCE_STOP_DEPENDENCIES,
    () => ownsActiveJobLease(job.id, fence),
  );
  if (!observation || !ownsActiveJobLease(job.id, fence)) {
    return stopConfirmationError(promptId, "the worker lost ownership during confirmation");
  }
  if (observation.state === "absent") return { state: "confirmed" };
  if (observation.state === "active" || observation.state === "terminal") {
    return { state: "continue" };
  }
  return stopConfirmationError(promptId, observation.error);
}

/**
 * Universal worker polling: outages, unknown history, and timeouts are holds,
 * never terminal verdicts. The worker keeps both leases and re-observes until
 * ComfyUI supplies terminal evidence or a stop is positively confirmed.
 */
async function pollAcceptedWorkerPrompt(
  job: JobRecord,
  promptId: string,
  fence: StrictJobWriteFence,
  shouldDetach: () => boolean,
  persist: boolean,
): Promise<ServerPollResult> {
  for (;;) {
    if (shouldDetach() || !ownsActiveJobLease(job.id, fence)) {
      return {
        phase: "indeterminate",
        output: null,
        error: "The worker detached before terminal prompt evidence.",
      };
    }
    const result = await pollPromptToTerminal(job.projectId, job.shotId!, promptId, {
      trackingPromptId: job.id,
      shouldDetach,
      shouldStop: () => getJob(job.id)?.stopRequested === true,
      confirmStop: (currentPromptId) =>
        confirmWorkerPromptStop(job, currentPromptId, fence),
      persist,
    });
    if (result.phase !== "indeterminate") return result;
    if (shouldDetach() || !ownsActiveJobLease(job.id, fence)) return result;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

type OrdinarySubmissionPhase = "submitting" | "accepted" | "ambiguous";

function ordinarySubmission(job: JobRecord | null): {
  phase: OrdinarySubmissionPhase;
  promptId: string;
} | null {
  // The durable store normally supplies an object, but this parser also sits
  // on the worker-supervision boundary. A malformed claimed row must flow to
  // the supervised dispatch/error path instead of crashing the iteration
  // while the public-alpha quarantine is only classifying it.
  const value = objectValue(job?.result)?.ordinarySubmission;
  if (!value || typeof value !== "object") return null;
  const candidate = value as { phase?: unknown; promptId?: unknown };
  if (
    (candidate.phase !== "submitting" &&
      candidate.phase !== "accepted" &&
      candidate.phase !== "ambiguous") ||
    typeof candidate.promptId !== "string"
  ) {
    return null;
  }
  return { phase: candidate.phase, promptId: candidate.promptId };
}

function persistOrdinarySubmission(
  job: JobRecord,
  promptId: string,
  phase: OrdinarySubmissionPhase,
  fence: StrictJobWriteFence,
  error?: string,
): JobRecord | null {
  const current = getJob(job.id);
  if (!current) return null;
  return updateJobStrict(
    job.id,
    {
      promptId,
      result: {
        ...current.result,
        ordinarySubmission: {
          phase,
          promptId,
          ...(error ? { error } : {}),
        },
      },
    },
    fence,
  );
}

/**
 * Attach a durable deterministic candidate once ComfyUI proves it exists.
 * Absence is never retry authority: the original HTTP request may still be in
 * flight and local ComfyUI does not deduplicate caller-supplied prompt ids.
 */
async function deterministicPromptDisposition(
  job: JobRecord,
  promptId: string,
  fence: StrictJobWriteFence,
  shouldDetach: () => boolean,
): Promise<"attach" | "detach"> {
  for (;;) {
    if (shouldDetach() || !ownsActiveJobLease(job.id, fence)) return "detach";
    const observation = await observePromptForSafeStop(promptId).catch(
      (error): PromptStopObservation => ({
        state: "indeterminate",
        error: renderStageErrorMessage(error),
      }),
    );
    if (observation.state === "active" || observation.state === "terminal") {
      return "attach";
    }
    // `absent` and transport-indeterminate both retain the exact durable
    // candidate. A human may reconcile a permanently ambiguous submission;
    // the worker must not queue a potentially duplicate render.
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/**
 * Resolve a durable reference stop at worker entry/recovery. Before POST the
 * old immediate behavior is safe. At or after `submitting`, only confirmed
 * absence may take the stopped terminal path; active/terminal prompts continue
 * through normal attachment and receipt-bound settlement.
 */
export async function resolveReferenceStopRequest(
  job: JobRecord,
  fence: StrictJobWriteFence,
  dependencyOverrides: Partial<ReferenceStopDependencies> = {},
): Promise<ReferenceStopDisposition> {
  const current = getJob(job.id);
  if (!current?.stopRequested) return "not-requested";
  const dependencies = {
    ...REFERENCE_STOP_DEPENDENCIES,
    ...dependencyOverrides,
  };
  if (!crossedReferenceSubmissionBoundary(current)) {
    const stopped = await failReferenceRender(
      job,
      "Render stopped.",
      { phase: "stopped" },
      fence,
      "stopped",
      dependencies.freeIfHeavyResident,
    );
    return stopped ? "stopped" : "held";
  }

  const promptId = referenceStopPromptId(current);
  if (!promptId) return "held";
  const confirmation = await confirmReferencePromptStop(
    job,
    promptId,
    fence,
    dependencies,
  );
  if (confirmation.state === "indeterminate") return "held";
  if (confirmation.state === "continue") return "continue";

  const stopped = await failReferenceRender(
    job,
    "Render stopped.",
    { phase: "stopped" },
    fence,
    "stopped",
    dependencies.freeIfHeavyResident,
  );
  return stopped ? "stopped" : "held";
}

function requestReferenceSemanticMeasurements(input: {
  runId: string;
  artifactSha256: string;
  durationSeconds: number;
}): void {
  try {
    recordLtxReferenceSemanticMeasurementsRequested(input);
  } catch (error) {
    // Advisory CPU instrumentation must never quarantine or relabel a proven
    // render. The durable media-probe remains visible when request persistence
    // fails, and a later explicit request can retry the measurement slice.
    telemetryDeadLetter("render-job-server.requestLtxSemanticMeasurements", error);
  }
}

function wakeReferenceSemanticMeasurements(
  dependencies: ReferenceSettlementDependencies,
): void {
  try {
    dependencies.wakeSemanticMeasurements();
  } catch (error) {
    telemetryDeadLetter("render-job-server.wakeLtxSemanticMeasurements", error);
  }
}

export async function settleReferenceRender(
  job: JobRecord,
  promptId: string,
  pollResult: ServerPollResult,
  fence: StrictJobWriteFence,
  dependencyOverrides: Partial<ReferenceSettlementDependencies> = {},
): Promise<void> {
  const dependencies = {
    ...REFERENCE_SETTLEMENT_DEPENDENCIES,
    ...dependencyOverrides,
  };
  const current = getJob(job.id);
  const prepared = referenceParityPreparation(current);
  const candidate = referenceCandidate(current);
  const snapshot = referenceSnapshot(current);
  if (!snapshot) {
    throw new Error("The guarded LTX Run lost its durable input snapshot.");
  }

  // A receipt-bound clip may already have crossed the atomic project CAS when
  // the worker crashed. That completed project transition is authoritative:
  // finish the Run from append-only evidence without consulting mutable
  // catalog/history/filesystem state or archiving the previous take twice.
  const checkpoint = readLtxReferenceSettlementCheckpoint(job.id, promptId, snapshot);
  if (checkpoint.inputIntegrityFailure) {
    await failReferenceRender(
      job,
      `The frozen LTX input previously failed integrity: ${checkpoint.inputIntegrityFailure}`,
      {
        phase: "failed",
        inputIntegrityFailure: checkpoint.inputIntegrityFailure,
        ...(pollResult.output ? { rejectedOutput: pollResult.output } : {}),
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  }
  if (candidate && candidate.graphSha256 !== checkpoint.acceptedGraphSha256) {
    holdReferenceSettlement(
      job,
      "The durable candidate graph conflicts with the append-only accepted graph.",
      fence,
    );
    return;
  }
  if (
    checkpoint.output.state === "present"
    && pollResult.phase === "completed"
    && pollResult.output
    && !badRef(pollResult.output)
    && !sameReference(pollResult.output, checkpoint.output.output)
  ) {
    holdReferenceSettlement(
      job,
      "The completed poll output conflicts with the append-only output receipt.",
      fence,
    );
    return;
  }
  if (checkpoint.executed.state === "failed") {
    const failureEvidence = objectValue(checkpoint.executed.evidence);
    if (
      failureEvidence?.status === REFERENCE_EXECUTION_LOST_STATUS
      && typeof failureEvidence.message === "string"
    ) {
      /*
       * ComfyUI lost the accepted prompt (`stepReferenceAcceptedPromptAbsence`).
       * Its reason is written as it stands, never as "output quarantined", and
       * no `templateParity` failure is written: nothing was compared, and
       * parity readers (reference-render-stop, qa/intelligence) would report
       * a parity failure that never happened. The stale "Lost track of
       * render." hold of an earlier claim is cleared.
       */
      await failReferenceRender(
        job,
        failureEvidence.message,
        {
          phase: "failed",
          executionLost: failureEvidence,
          settlementHold: null,
        },
        fence,
        "failed",
        dependencies.freeIfHeavyResident,
      );
      return;
    }
    const detail = typeof failureEvidence?.message === "string"
      ? failureEvidence.message
      : "The executed graph did not satisfy the accepted submitted-graph contract.";
    await failReferenceRender(
      job,
      `LTX reference output quarantined: ${detail}`,
      {
        templateParity: {
          ...(failureEvidence ?? {}),
          status: "failed",
          ok: false,
        },
        phase: "failed",
        ...(pollResult.output ? { rejectedOutput: pollResult.output } : {}),
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  }
  if (
    checkpoint.executed.state === "present"
    && checkpoint.output.state === "present"
  ) {
    const project = await getProject(job.projectId);
    const shot = project?.shots.find((value) => value.id === job.shotId);
    const appearsAlreadyAdopted = !!shot
      && shot.promptId === null
      && shot.status === "completed"
      && shot.stage === "done"
      && shot.clipRunId === job.id
      && sameReference(shot.clip, checkpoint.output.output)
      && sameReference(shot.output, checkpoint.output.output);
    if (appearsAlreadyAdopted) {
      const expectedSnapshot = referenceSnapshot(current);
      if (!expectedSnapshot) return;
      const adoption = await adoptVerifiedLtxReferenceClip({
        projectId: job.projectId,
        shotId: job.shotId!,
        expectedJobId: job.id,
        output: checkpoint.output.output,
        expectedSnapshot,
      });
      if (adoption.outcome !== "already-adopted") return;
      const durationSeconds = checkpoint.output.durationSeconds ?? 0;
      if (!mergeJobResultStrict(
        job.id,
        {
          templateParity: checkpoint.executed.parity,
          output: checkpoint.output.output,
          outputArtifact: {
            sha256: checkpoint.output.sha256,
            byteLength: checkpoint.output.byteLength,
          },
          phase: "completed",
          outputProbe: { durationSeconds, mediaKind: "video" },
        },
        fence,
      )) return;
      requestReferenceSemanticMeasurements({
        runId: job.id,
        artifactSha256: checkpoint.output.sha256,
        durationSeconds,
      });
      await dependencies.freeIfHeavyResident();
      if (!ownsActiveJobLease(job.id, fence)) return;
      const terminal = updateJobStrict(
        job.id,
        { status: "succeeded", finishedAt: now() },
        fence,
      );
      if (terminal) wakeReferenceSemanticMeasurements(dependencies);
      return;
    }
  }
  const settlementSnapshot = referenceSnapshot(current);
  if (!settlementSnapshot) {
    await failReferenceRender(
      job,
      "The durable LTX input snapshot disappeared before terminal verification.",
      {
        phase: "failed",
        ...(pollResult.output ? { rejectedOutput: pollResult.output } : {}),
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  }
  try {
    await assertLtxReferenceArtifactIdentity(
      settlementSnapshot,
      settlementSnapshot.frozenKeyframe,
      "The frozen LTX input keyframe",
    );
  } catch (error) {
    if (error instanceof LtxReferenceArtifactIntegrityError) {
      try {
        recordLtxReferenceInputIntegrityFailure({ runId: job.id, error });
      } catch (receiptError) {
        holdReferenceSettlement(
          job,
          `Could not persist frozen-input integrity evidence: ${renderStageErrorMessage(receiptError)}`,
          fence,
        );
        return;
      }
    }
    await failReferenceRender(
      job,
      renderStageErrorMessage(error),
      {
        phase: "failed",
        ...(pollResult.output ? { rejectedOutput: pollResult.output } : {}),
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  }
  let evidence: Record<string, unknown>;
  let executedWorkflow: Record<string, unknown> | undefined;
  let appendExecutedTerminal = false;
  if (checkpoint.executed.state === "present") {
    evidence = {
      ...(objectValue(checkpoint.executed.parity) ?? {}),
      status: "verified",
      ok: true,
      promptId,
    };
    executedWorkflow = checkpoint.executed.graph;
  } else {
    const history = await dependencies.readTerminalHistory(promptId);
    const verification = verifyAcceptedLtxI2vHistoryParity({
      preparedReceipt: checkpoint.preparedReceipt,
      acceptedWorkflow: checkpoint.acceptedGraph,
      ...(candidate ? { durableCandidate: candidate.graph } : {}),
      history,
      promptId,
      // ADMITTED intent, read from the Run's own evidence — not the sovereign
      // default and not the receipt being checked. Hardcoding this was the fifth
      // handshake: an Ingredients Run ComfyUI executed perfectly was sealed as an
      // execution failure because its raw SHA and slot set could never match the
      // i2v pins.
      packageId: settlementPackageId(settlementSnapshot),
    });
    evidence = parityEvidence(verification, prepared?.preparedAt ?? null);
    executedWorkflow = verification.executedWorkflow;
    // These statuses describe an instrument that did not expose a trustworthy
    // executed graph. They are not positive evidence that ComfyUI executed the
    // wrong graph, so never seal an immutable execution failure from them.
    // Keep ownership/residency held and let a successor retry the observation.
    if (
      verification.status === "history-unavailable"
      || verification.status === "history-missing"
      || verification.status === "history-malformed"
    ) {
      holdReferenceSettlement(job, verification.message, fence);
      return;
    }
    appendExecutedTerminal = true;
  }

  if (!ownsActiveJobLease(job.id, fence)) return;

  if (executedWorkflow) {
    try {
      recordExecutedRenderWorkflow({
        jobId: job.id,
        promptId,
        templateId: LTX_REFERENCE_TEMPLATE_ID,
        workflow: executedWorkflow,
      });
    } catch (error) {
      telemetryDeadLetter("render-job-server.recordExecutedRenderWorkflow.reference", error);
    }
  }

  const evidenceOk =
    evidence.ok === true
    && evidence.status === "verified"
    && executedWorkflow !== undefined;
  if (appendExecutedTerminal) {
    try {
      if (evidenceOk && executedWorkflow) {
        recordLtxReferenceExecutedGraph({
          runId: job.id,
          promptId,
          workflow: executedWorkflow,
          parityEvidence: evidence,
        });
      } else {
        recordLtxReferenceExecutionFailure({
          runId: job.id,
          promptId,
          evidence,
        });
      }
    } catch (error) {
      const message =
        `LTX reference output quarantined because executed-graph receipt evidence could not be persisted: ${renderStageErrorMessage(error)}`;
      await failReferenceRender(
        job,
        message,
        {
          templateParity: {
            ...evidence,
            status: "receipt-persistence-failed",
            ok: false,
            message,
          },
          phase: "failed",
          ...(pollResult.output ? { rejectedOutput: pollResult.output } : {}),
        },
        fence,
        "failed",
        dependencies.freeIfHeavyResident,
      );
      return;
    }
  }
  if (!ownsActiveJobLease(job.id, fence)) return;

  if (!evidenceOk) {
    const message =
      typeof evidence.message === "string"
        ? `LTX reference output quarantined: ${evidence.message}`
        : "LTX reference output quarantined because executed-graph parity was not verified.";
    await failReferenceRender(
      job,
      message,
      {
        templateParity: evidence,
        phase: "failed",
        ...(pollResult.output ? { rejectedOutput: pollResult.output } : {}),
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  }

  if (checkpoint.output.state === "failed") {
    await failReferenceRender(
      job,
      checkpoint.output.reason,
      {
        templateParity: evidence,
        phase: "failed",
        ...(checkpoint.output.output
          ? { rejectedOutput: checkpoint.output.output }
          : {}),
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  }

  if (checkpoint.output.state === "pending" && pollResult.phase === "indeterminate") {
    holdReferenceSettlement(
      job,
      pollResult.error ?? "ComfyUI terminal state is currently indeterminate.",
      fence,
    );
    return;
  }

  let settlementOutput: ComfyRef;
  let decodedSeconds: number;
  let outputArtifact: { sha256: string; byteLength: number };
  if (checkpoint.output.state === "present") {
    settlementOutput = checkpoint.output.output;
    for (const key of ["candidateOutput", "output"] as const) {
      const resultRef = jobResultReference(current?.result[key]);
      if (resultRef && !sameReference(resultRef, settlementOutput)) {
        holdReferenceSettlement(
          job,
          `The durable ${key} conflicts with the append-only output artifact.`,
          fence,
        );
        return;
      }
    }
    decodedSeconds = checkpoint.output.durationSeconds
      ?? await dependencies.probeClipSeconds(settlementOutput).catch(() => 0);
    if (!Number.isFinite(decodedSeconds) || decodedSeconds <= 0.1) {
      holdReferenceSettlement(
        job,
        "The receipt-bound output has no recoverable duration measurement.",
        fence,
      );
      return;
    }
    try {
      // Before the first project CAS, re-hash the locator. Re-appending the
      // same output/measurement is idempotent; changed bytes conflict and hold.
      outputArtifact = await recordLtxReferenceOutput({
        runId: job.id,
        output: settlementOutput,
        durationSeconds: decodedSeconds,
        mediaKind: "video",
      });
    } catch (error) {
      holdReferenceSettlement(
        job,
        `The receipt-bound output bytes are unavailable or changed: ${renderStageErrorMessage(error)}`,
        fence,
      );
      return;
    }
  } else if (
    pollResult.phase !== "completed"
    || !pollResult.output
    || badRef(pollResult.output)
    || !isVideoRef(pollResult.output)
  ) {
    const message =
      pollResult.error ?? "The verified LTX reference graph did not produce a valid output clip.";
    try {
      recordLtxReferenceOutputFailure({
        runId: job.id,
        reason: message,
        ...(
          pollResult.output && !badRef(pollResult.output)
            ? { output: pollResult.output }
            : {}
        ),
      });
    } catch (error) {
      const receiptMessage =
        `${message} Output-failure receipt evidence could not be persisted: ${renderStageErrorMessage(error)}`;
      await failReferenceRender(
        job,
        receiptMessage,
        {
          templateParity: evidence,
          phase: "failed",
          outputReceipt: { status: "failed", message: receiptMessage },
          ...(pollResult.output ? { rejectedOutput: pollResult.output } : {}),
        },
        fence,
        "failed",
        dependencies.freeIfHeavyResident,
      );
      return;
    }
    await failReferenceRender(
      job,
      message,
      {
        templateParity: evidence,
        phase: pollResult.phase,
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  } else {
    settlementOutput = pollResult.output;
    const probed = await dependencies.probeClipSeconds(settlementOutput).then(
      seconds => ({ seconds, unfinished: null }),
      (error: unknown) => ({ seconds: 0, unfinished: unfinishedProbe(error) }),
    );
    if (probed.unfinished !== null) {
      // A decode that was cut off measured nothing about the output (2026-11-19). It used to settle with however far
      // the decode got as the duration; failing the render as unreadable would be as wrong. Held, like an
      // indeterminate poll, for the next settlement step to measure again.
      holdReferenceSettlement(job, `The output's decoded duration could not be measured: ${probed.unfinished}`, fence);
      return;
    }
    decodedSeconds = probed.seconds;
    if (!Number.isFinite(decodedSeconds) || decodedSeconds <= 0.1) {
    const message =
      "The verified LTX reference graph produced an unreadable or empty video output.";
    try {
      recordLtxReferenceOutputFailure({
        runId: job.id,
        reason: message,
          output: settlementOutput,
      });
    } catch (error) {
      const receiptMessage =
        `${message} Output-failure receipt evidence could not be persisted: ${renderStageErrorMessage(error)}`;
      await failReferenceRender(
        job,
        receiptMessage,
        {
          templateParity: evidence,
          phase: "failed",
            rejectedOutput: settlementOutput,
          outputReceipt: { status: "failed", message: receiptMessage },
        },
        fence,
        "failed",
        dependencies.freeIfHeavyResident,
      );
      return;
    }
    await failReferenceRender(
      job,
      message,
      {
        templateParity: evidence,
        phase: "failed",
          rejectedOutput: settlementOutput,
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
    }

    try {
      outputArtifact = await recordLtxReferenceOutput({
        runId: job.id,
        output: settlementOutput,
        durationSeconds: decodedSeconds,
        mediaKind: "video",
      });
    } catch (error) {
      const message =
        `LTX reference output quarantined because its exact artifact receipt could not be persisted: ${renderStageErrorMessage(error)}`;
      await failReferenceRender(
        job,
        message,
        {
          templateParity: evidence,
          phase: "failed",
          rejectedOutput: settlementOutput,
          outputReceipt: { status: "failed", message },
        },
        fence,
        "failed",
        dependencies.freeIfHeavyResident,
      );
      return;
    }
  }
  if (!ownsActiveJobLease(job.id, fence)) return;

  // Persist verified evidence before touching the shot. On a crash, the next
  // owner re-verifies history and idempotently resumes at the adoption CAS.
  if (!mergeJobResultStrict(
    job.id,
    {
      templateParity: evidence,
      phase: "verified",
      candidateOutput: settlementOutput,
      outputArtifact,
      outputProbe: { durationSeconds: decodedSeconds, mediaKind: "video" },
    },
    fence,
  )) {
    return;
  }
  if (!ownsActiveJobLease(job.id, fence)) return;

  const expectedSnapshot = referenceSnapshot(getJob(job.id));
  if (!expectedSnapshot) {
    await failReferenceRender(
      job,
      "The durable LTX input snapshot disappeared before adoption.",
      {
        templateParity: evidence,
        phase: "failed",
        rejectedOutput: settlementOutput,
      },
      fence,
      "failed",
      dependencies.freeIfHeavyResident,
    );
    return;
  }

  // From the first CAS attempt onward, any exception is resumable—not a render
  // failure. The successor re-verifies history, observes adopted/already-adopted,
  // and finishes the ledger without relabelling a good clip as failed.
  let adoption: Awaited<ReturnType<typeof adoptVerifiedLtxReferenceClip>>;
  try {
    adoption = await adoptVerifiedLtxReferenceClip({
      projectId: job.projectId,
      shotId: job.shotId!,
      expectedJobId: job.id,
      output: settlementOutput,
      expectedSnapshot,
    });
  } catch {
    return;
  }
  try {
    if (!ownsActiveJobLease(job.id, fence)) return;
    if (adoption.outcome === "diverged") {
      await failReferenceRender(
        job,
        `The verified graph was not adopted because declared inputs changed: ${adoption.divergence.join(", ")}.`,
        {
          templateParity: evidence,
          phase: "failed",
          rejectedOutput: settlementOutput,
          inputDivergence: adoption.divergence,
        },
        fence,
        "failed",
        dependencies.freeIfHeavyResident,
      );
      return;
    }
    if (adoption.outcome === "stale") {
      await failReferenceRender(
        job,
        "The executed graph was verified, but this job no longer owns the shot's clip stage.",
        {
          templateParity: evidence,
          phase: "failed",
          rejectedOutput: settlementOutput,
        },
        fence,
        "failed",
        dependencies.freeIfHeavyResident,
      );
      return;
    }

    if (!mergeJobResultStrict(
      job.id,
      {
        templateParity: evidence,
        output: settlementOutput,
        outputArtifact,
        phase: "completed",
        outputProbe: { durationSeconds: decodedSeconds, mediaKind: "video" },
      },
      fence,
    )) {
      return;
    }
    requestReferenceSemanticMeasurements({
      runId: job.id,
      artifactSha256: outputArtifact.sha256,
      durationSeconds: decodedSeconds,
    });
    // Hold the active lease through `/free`; only then may another heavy job
    // enter the guardian. If ownership changes during release, detach and let
    // the successor idempotently terminalize this already-adopted result.
    await dependencies.freeIfHeavyResident();
    if (!ownsActiveJobLease(job.id, fence)) return;
    const terminal = updateJobStrict(
      job.id,
      {
        status: "succeeded",
        finishedAt: now(),
      },
      fence,
    );
    if (!terminal) return;
    wakeReferenceSemanticMeasurements(dependencies);
  } catch {
    return;
  }
}

function parsedReferenceTerminalResult(value: unknown): ServerPollResult | null {
  const object = objectValue(value);
  if (
    object?.phase !== "completed"
    && object?.phase !== "failed"
    && object?.phase !== "stopped"
    && object?.phase !== "indeterminate"
  ) return null;
  const output = jobResultReference(object.output);
  if (object.output != null && !output) return null;
  if (object.error !== null && typeof object.error !== "string") return null;
  return {
    phase: object.phase,
    output,
    error: object.error,
  };
}

/** What `driveReferenceSettlement` hands its poll callback. */
export interface ReferencePollHooks {
  readonly acceptedAbsence: (promptId: string, phase: RenderStatus["phase"]) => Promise<AcceptedAbsenceVerdict>;
}

const CONTINUE_POLLING: AcceptedAbsenceVerdict = { state: "continue" };

/**
 * A PROMPT COMFYUI LOST, SETTLED ON THE SHOT CLIP LANE (2026-09-26).
 *
 * Before this, the clip lane held such a Run forever: the poll turned 41
 * unknowns into "Lost track of render.", the Run was held, its 2-minute lease
 * ran out, it was re-claimed, attached to the same dead prompt and polled
 * again, about every four minutes, with the heavy slot held throughout; the
 * 12-minute queue sweep never fired because the worker's heartbeat kept the
 * row fresh. On the DGX Spark a BF16 clip OOM-killed ComfyUI twice that day
 * and only a queue kill ended either Run.
 *
 * The count, its constants and the lost sentence are
 * `lib/projects/accepted-prompt-absence.ts`, shared with the Workflow Package
 * lane. The verdict (`acceptedPromptAbsenceAfter`) and the 500 ms confirming
 * read are this lane's own, and differ from that lane's (it clears only on
 * active, and confirms after 350 ms; see that file's header). This is called
 * by the poller after each read that did not throw. It never throws, and it
 * says "lost" only after the evidence is in the receipt:
 *
 *   - a positive read (queued, rendering) clears the durable count;
 *   - an `unknown` read is NOT counted: it is also what an unreadable
 *     /history returns. It is only a cue to ask the four-state observer, and
 *     only for a Run this worker still owns, that no stop was asked of (the
 *     stop path owns a stop and still wins), and whose ledger promptId is
 *     this prompt (the acceptance proof the stop path uses; the checkpoint
 *     already required a `submitted-graph:accepted` receipt, so a Run still
 *     submitting, or with an ambiguous probe, never reaches this);
 *   - `absent`, confirmed by the second read, steps the count in
 *     `result.referenceAcceptedPromptAbsence` (fenced: a superseded worker
 *     writes nothing and counts nothing); active or terminal clears it;
 *     indeterminate leaves it as it is;
 *   - at the verdict, the executed-graph FAILURE receipt is written first
 *     (evidence.status "execution-lost"), and only then is "lost" returned.
 *     Settlement then finishes through the existing receipt branch, which is
 *     also the crash-replay cursor. A receipt that cannot be written is not
 *     "lost": the poll continues and the next absent read tries again, unless
 *     the receipt is already there (a write that committed and then threw, or
 *     a predecessor's; the ledger refuses a second, different payload), in
 *     which case the recorded reason is the verdict.
 */
async function stepReferenceAcceptedPromptAbsence(
  job: JobRecord,
  promptId: string,
  phase: RenderStatus["phase"],
  fence: StrictJobWriteFence,
  snapshot: LtxReferenceJobSnapshot,
  dependencies: ReferenceSettlementDependencies,
): Promise<AcceptedAbsenceVerdict> {
  try {
    const current = getJob(job.id);
    if (!current) return CONTINUE_POLLING;
    const clear = () => {
      if (getJob(job.id)?.result.referenceAcceptedPromptAbsence != null) {
        mergeJobResultStrict(job.id, { referenceAcceptedPromptAbsence: null }, fence);
      }
    };
    if (phase !== "unknown") {
      clear();
      return CONTINUE_POLLING;
    }
    if (
      !ownsActiveJobLease(job.id, fence)
      || current.stopRequested
      || current.promptId !== promptId
    ) return CONTINUE_POLLING;

    const observation = await confirmAbsentObservation(
      promptId,
      await observePromptOnce(dependencies.observePrompt, promptId),
      dependencies,
      () => ownsActiveJobLease(job.id, fence),
    );
    if (!observation) return CONTINUE_POLLING;
    /* A stop asked for while ComfyUI was being read is still the stop path's. */
    const latest = getJob(job.id);
    if (!latest || latest.stopRequested) return CONTINUE_POLLING;
    const verdict = acceptedPromptAbsenceAfter(
      parseAcceptedPromptAbsence(latest.result.referenceAcceptedPromptAbsence),
      observation.state,
      dependencies.now().toISOString(),
    );
    if (verdict.kind === "clear") {
      clear();
      return CONTINUE_POLLING;
    }
    if (verdict.kind === "unchanged") return CONTINUE_POLLING;
    if (!mergeJobResultStrict(job.id, { referenceAcceptedPromptAbsence: verdict.absence }, fence)) {
      return CONTINUE_POLLING;
    }
    if (!verdict.lost) return CONTINUE_POLLING;

    const message = acceptedPromptLostReason(
      verdict,
      lostRenderMemoryAdvice(dependencies.hostMemoryWatch(promptId)),
    );
    try {
      dependencies.recordExecutionFailure({
        runId: job.id,
        promptId,
        evidence: {
          status: REFERENCE_EXECUTION_LOST_STATUS,
          ok: false,
          promptId,
          message,
          streak: verdict.absence.streak,
          firstObservedAt: verdict.absence.firstObservedAt,
          lastObservedAt: verdict.absence.lastObservedAt,
          spanMs: verdict.spanMs,
        },
      });
    } catch {
      const recorded = readLtxReferenceSettlementCheckpoint(job.id, promptId, snapshot).executed;
      if (recorded.state !== "failed") return CONTINUE_POLLING;
      const evidence = objectValue(recorded.evidence);
      return {
        state: "lost",
        error: typeof evidence?.message === "string"
          ? evidence.message
          : "The executed graph already carries a failure receipt.",
      };
    }
    return { state: "lost", error: message };
  } catch {
    return CONTINUE_POLLING;
  }
}

/**
 * Drive a reference Run from its durable checkpoint before consulting ComfyUI.
 * The poll callback is deliberately lazy so terminal receipt evidence and a
 * sealed prior poll result can resume without any queue/history observation.
 * It is handed the lost-prompt hook (`stepReferenceAcceptedPromptAbsence`),
 * which the production poll passes to `pollPromptToTerminal`.
 */
export async function driveReferenceSettlement(
  job: JobRecord,
  promptId: string,
  fence: StrictJobWriteFence,
  pollTerminal: (hooks: ReferencePollHooks) => Promise<ServerPollResult>,
  dependencyOverrides: Partial<ReferenceSettlementDependencies> = {},
): Promise<void> {
  const dependencies = {
    ...REFERENCE_SETTLEMENT_DEPENDENCIES,
    ...dependencyOverrides,
  };
  try {
    const snapshot = referenceSnapshot(getJob(job.id) ?? job);
    if (!snapshot) {
      throw new Error("The guarded LTX Run lost its durable input snapshot.");
    }
    const checkpoint = readLtxReferenceSettlementCheckpoint(job.id, promptId, snapshot);
    const latest = getJob(job.id);
    const sealed = parsedReferenceTerminalResult(latest?.result.referenceTerminalResult);
    const receiptCanResume =
      checkpoint.inputIntegrityFailure !== null
      || checkpoint.executed.state === "failed"
      || checkpoint.output.state !== "pending";
    let result: ServerPollResult;
    if (sealed) {
      result = sealed;
    } else if (receiptCanResume) {
      result = {
        phase: "indeterminate",
        output: null,
        error: "Resuming from append-only terminal receipt evidence.",
      };
    } else {
      result = await pollTerminal({
        acceptedAbsence: (observedPromptId, phase) =>
          stepReferenceAcceptedPromptAbsence(job, observedPromptId, phase, fence, snapshot, dependencies),
      });
      if (result.phase !== "indeterminate") {
        const updated = mergeJobResultStrict(
          job.id,
          { referenceTerminalResult: result },
          fence,
        );
        if (!updated) return;
      }
    }

    if (result.phase === "indeterminate" && !receiptCanResume) {
      holdReferenceSettlement(
        job,
        result.error ?? "ComfyUI terminal state is currently indeterminate.",
        fence,
      );
      return;
    }
    if (result.phase === "stopped") {
      await failReferenceRender(
        job,
        "Render stopped.",
        { phase: "stopped" },
        fence,
        "stopped",
        dependencies.freeIfHeavyResident,
      );
      return;
    }
    await settleReferenceRender(job, promptId, result, fence, dependencies);
  } catch (error) {
    holdReferenceSettlement(
      job,
      `Reference settlement checkpoint could not be reconstructed: ${renderStageErrorMessage(error)}`,
      fence,
    );
  }
}

export interface LtxReferenceAdmissionReconciliationDependencies {
  list: typeof listAdmittingLtxReferenceJobs;
  get: typeof getJob;
  getProject: typeof getProject;
  claimShot: typeof commitLtxReferenceEnqueueClaim;
  recordClaim: typeof recordLtxReferenceShotClaim;
  activate: typeof activateLtxReferenceJob;
  failAdmission: typeof failLtxReferenceJobAdmission;
  stopAdmission: typeof stopLtxReferenceJobAdmission;
  releaseShot: typeof failOwnedLtxReferenceClip;
  verifyInput: typeof assertLtxReferenceArtifactIdentity;
}

const LTX_REFERENCE_ADMISSION_DEPENDENCIES: LtxReferenceAdmissionReconciliationDependencies = {
  list: listAdmittingLtxReferenceJobs,
  get: getJob,
  getProject,
  claimShot: commitLtxReferenceEnqueueClaim,
  recordClaim: recordLtxReferenceShotClaim,
  activate: activateLtxReferenceJob,
  failAdmission: failLtxReferenceJobAdmission,
  stopAdmission: stopLtxReferenceJobAdmission,
  releaseShot: failOwnedLtxReferenceClip,
  verifyInput: assertLtxReferenceArtifactIdentity,
};

export interface LtxReferenceAdmissionReconciliationSummary {
  activated: number;
  failed: number;
  held: number;
}

async function terminalizeLtxReferenceAdmission(
  job: JobRecord,
  message: string,
  stopped: boolean,
  dependencies: LtxReferenceAdmissionReconciliationDependencies,
): Promise<"failed" | "held"> {
  const identity = {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId ?? "",
  };
  if (!identity.shotId) return "held";
  try {
    const release = await dependencies.releaseShot({
      projectId: identity.projectId,
      shotId: identity.shotId,
      expectedJobId: identity.id,
      error: message,
    });
    if (
      release.outcome === "stale"
      && release.shot?.promptId === identity.id
    ) {
      return "held";
    }
    const terminal = stopped
      ? dependencies.stopAdmission(identity)
      : dependencies.failAdmission(identity, message);
    const observed = terminal ?? dependencies.get(identity.id);
    return observed?.status === "failed" || observed?.status === "stopped"
      ? "failed"
      : "held";
  } catch {
    return "held";
  }
}

/**
 * Complete or fail the crash-safe cross-store admission before a worker may
 * claim it. Route and reconciler use the same frozen Shot revision and patch.
 */
export async function reconcileLtxReferenceAdmissions(
  dependencyOverrides: Partial<LtxReferenceAdmissionReconciliationDependencies> = {},
): Promise<LtxReferenceAdmissionReconciliationSummary> {
  const dependencies = {
    ...LTX_REFERENCE_ADMISSION_DEPENDENCIES,
    ...dependencyOverrides,
  };
  const summary: LtxReferenceAdmissionReconciliationSummary = {
    activated: 0,
    failed: 0,
    held: 0,
  };

  for (const job of dependencies.list()) {
    if (
      job.kind !== "render-stage"
      || job.status !== "admitting"
      || job.stage !== "clip"
      || job.payload.lane !== "ltx-template-reference"
      || !job.shotId
    ) {
      summary.held += 1;
      continue;
    }
    const snapshot = referenceSnapshot(job);
    if (!snapshot) {
      const outcome = await terminalizeLtxReferenceAdmission(
        job,
        "The durable LTX reference admission snapshot is malformed or unsupported.",
        false,
        dependencies,
      );
      summary[outcome] += 1;
      continue;
    }
    let priorIntegrityFailure: string | null;
    try {
      priorIntegrityFailure = readLtxReferenceInputIntegrityFailure(job.id);
    } catch {
      summary.held += 1;
      continue;
    }
    if (priorIntegrityFailure) {
      const outcome = await terminalizeLtxReferenceAdmission(
        job,
        `The frozen LTX input previously failed integrity: ${priorIntegrityFailure}`,
        false,
        dependencies,
      );
      summary[outcome] += 1;
      continue;
    }
    if (job.stopRequested) {
      const outcome = await terminalizeLtxReferenceAdmission(
        job,
        "The LTX reference Run was stopped during admission.",
        true,
        dependencies,
      );
      summary[outcome] += 1;
      continue;
    }

    const project = await dependencies.getProject(job.projectId);
    const shot = project?.shots.find((candidate) => candidate.id === job.shotId) ?? null;
    if (!project || !shot) {
      const outcome = await terminalizeLtxReferenceAdmission(
        job,
        "The LTX reference shot disappeared during admission.",
        false,
        dependencies,
      );
      summary[outcome] += 1;
      continue;
    }
    const divergence = ltxReferenceSnapshotDivergence(snapshot, project, shot);
    if (divergence.length > 0) {
      const outcome = await terminalizeLtxReferenceAdmission(
        job,
        `The queued LTX reference inputs changed during admission: ${divergence.join(", ")}.`,
        false,
        dependencies,
      );
      summary[outcome] += 1;
      continue;
    }
    try {
      await dependencies.verifyInput(
        snapshot,
        snapshot.frozenKeyframe,
        "The frozen LTX input keyframe",
      );
    } catch (error) {
      if (error instanceof LtxReferenceArtifactIntegrityError) {
        try {
          recordLtxReferenceInputIntegrityFailure({ runId: job.id, error });
        } catch {
          summary.held += 1;
          continue;
        }
      }
      const outcome = await terminalizeLtxReferenceAdmission(
        job,
        renderStageErrorMessage(error),
        false,
        dependencies,
      );
      summary[outcome] += 1;
      continue;
    }

    let ownsShot = (
      shot.promptId === job.id
      && (shot.status === "queued" || shot.status === "rendering")
      && shot.stage === "clip"
    );
    if (!ownsShot) {
      const claim = await dependencies.claimShot(
        project.id,
        shot.id,
        snapshot,
        job.id,
        {
          stage: "clip",
          status: "queued",
          error: null,
          promptId: job.id,
        },
      );
      ownsShot = claim.outcome === "claimed" || (
        claim.outcome === "busy"
        && claim.shot?.promptId === job.id
        && (claim.shot.status === "queued" || claim.shot.status === "rendering")
        && claim.shot.stage === "clip"
      );
      if (!ownsShot) {
        const reason = claim.outcome === "missing"
          ? "The LTX reference shot disappeared during admission."
          : claim.outcome === "stale"
            ? "The shot changed before the LTX reference Run could claim it."
            : "Another Run owns the shot targeted by this LTX reference admission.";
        const outcome = await terminalizeLtxReferenceAdmission(
          job,
          reason,
          false,
          dependencies,
        );
        summary[outcome] += 1;
        continue;
      }
    }

    const identity = { id: job.id, projectId: project.id, shotId: shot.id };
    const recordedClaim = dependencies.recordClaim(identity);
    if (!recordedClaim) {
      const outcome = await terminalizeLtxReferenceAdmission(
        job,
        "The guarded LTX reference Run could not durably prove its shot claim.",
        dependencies.get(job.id)?.stopRequested === true,
        dependencies,
      );
      summary[outcome] += 1;
      continue;
    }
    const activated = dependencies.activate(identity);
    const observed = activated ?? dependencies.get(job.id);
    if (
      observed
      && observed.kind === "render-stage"
      && observed.projectId === project.id
      && observed.shotId === shot.id
      && ["queued", "claimed", "running"].includes(observed.status)
    ) {
      summary.activated += 1;
      continue;
    }
    const outcome = await terminalizeLtxReferenceAdmission(
      job,
      "The guarded LTX reference Run could not complete admission.",
      observed?.stopRequested === true,
      dependencies,
    );
    summary[outcome] += 1;
  }
  return summary;
}

async function reconcileGpuAdmissions(generation: number): Promise<void> {
  await reconcileWorkflowPackageAdmissions();
  await reconcileLtxReferenceAdmissions();
  await reconcileWorkflowPackageRunInputs();
  const { advanceDirectorProofAuthorizations } = await import("@/lib/director/proof-authorization-server");
  await advanceDirectorProofAuthorizations(() => currentWorkerGeneration(WORKER_NAME) === generation);
  const { advanceDirectorAssetAuthorizations } = await import("@/lib/director/asset-development-server");
  await advanceDirectorAssetAuthorizations(() => currentWorkerGeneration(WORKER_NAME) === generation);
}

const gpuWorkerHost = createGpuWorkerHost(gpuWorkerHostState(), {
  boot: () => bootWorkerGeneration(WORKER_NAME),
  current: () => currentWorkerGeneration(WORKER_NAME),
  iterate: (generation) => runGpuWorkerIteration(generation),
  onStart: () => {
    ensureTraceComfyBridge();
    // The Lab flight recorder: its own subscriber on the same socket, every
    // step of a Lab Run written through, and the trace rows of Lab Runs it
    // never saw begin frozen before the trace table prunes them.
    ensureLabFlightRecorder({ deadLetter: telemetryDeadLetter });
  },
  trace: (event) => {
    emitTrace({
      source: "ledger",
      kind: event.kind,
      level: event.kind === "gpu-worker.boot" ? "info" : "warn",
      message: event.message,
      path: ["ledger", "worker-lease", "gpu-worker"],
      meta: event.meta,
    });
  },
  deadLetter: telemetryDeadLetter,
  now,
  isProduction: () => process.env.NODE_ENV === "production",
  owner: moduleOwner,
  // Replaced only by the dev compiler, after its dependency graph is built.
  // Raw Node / a missing plugin keeps the host's conservative reload policy.
  revision: "__ZB_GPU_WORKER_COMPILED_REVISION__",
});

/**
 * Start the durable GPU loop if it is not running, under the authoritative
 * generation. Safe to call from every enqueue path and from instrumentation:
 * the host delegates to the LATEST module copy, so a reference captured before
 * a hot reload still starts the current code.
 */
export function ensureGpuJobWorker(): void {
  gpuWorkerHost.ensure();
}

/** What the System page shows: which generation runs, and whether it is running. */
export function gpuWorkerStatus(): ReturnType<GpuWorkerHost["status"]> & {
  readonly authoritative: { generation: number; updatedAt: string | null } | null;
} {
  return { ...gpuWorkerHost.status(), authoritative: workerInstance(WORKER_NAME) };
}

/*
 * MODULE EVALUATION CHECKS THE COMPILED REVISION (#83). A cold development
 * route may load unchanged code again. The host preserves its current owner
 * for that revision; a newer changed build supersedes through the existing
 * generation fences. A missing build token keeps conservative supersession.
 * Production keeps its existing registration/start policy.
 */
/*
 * `gpuWorkerHost.register()` used to stand here, and it was the bug behind
 * every stalled successor since #83 shipped: in development `register()`
 * supersedes and STARTS the loop synchronously, at module evaluation, and the
 * loop's first iteration reaches for `GPU_WORKER_ITERATION_DEPENDENCIES` --
 * a `const` declared further down this file, still in its temporal dead zone.
 * "Cannot access 'GPU_WORKER_ITERATION_DEPENDENCIES' before initialization",
 * caught by the loop's dead-letter sink and never traced, so the supersede
 * trace said the successor took over while the successor had already died.
 * Found 2026-09-02 on the owner's first real drawer render: the old loop
 * retired mid-render, the lease lapsed, and nothing reclaimed the job.
 * The registration is now the LAST statement of this module.
 */

/** r11: the worker's idle point asks for the Director's 35B back (`restorePlannerAfterRenders`); never awaited, never throws. */
function defaultRestorePlanner(): void {
  void import("@/lib/projects/planner-residency").then(module => module.restorePlannerAfterRenders()).catch(() => undefined);
}
export interface GpuWorkerIterationDependencies {
  /** r11: at the idle point, ask for the Director's 35B back if a render released it (never awaited; never throws). */
  restorePlanner?: () => void;
  reconcile: (generation: number) => Promise<unknown>;
  vramClaimable: () => Promise<boolean>;
  /**
   * A claim hold nothing would clear (DGX Spark, 2026-12-09: `reclaimHeldPool`): once per hold, restart ComfyUI empty
   * in place, so a pool ComfyUI keeps through /free comes back while clips are queued. True means it restarted.
   */
  reclaimHeldPool(generation: number): Promise<boolean>;
  claim: typeof claimNextGpuJob;
  listActive: typeof listActiveGpuJobs;
  quarantinePausedJob(
    job: JobRecord,
    generation: number,
    message: string,
  ): Promise<boolean>;
  run(job: JobRecord, generation: number): Promise<void>;
  wait(ms: number): Promise<void>;
  deadLetter(site: string, error: unknown): void;
  /**
   * With nothing to claim, return a d0 the Cockpit set back to studio (DGX
   * Spark). True means time passed inside the heavy slot, so the ledger is
   * read again before the loop may end.
   */
  settleIdleMemoryPolicy(generation: number): Promise<boolean>;
  /**
   * With nothing to claim and nothing returned, reclaim an idle pool at the
   * OOM edge (DGX Spark, 2026-11-20: `reclaimIdlePoolAtOomEdge`). True means
   * time passed inside the heavy slot, so the ledger is read again.
   */
  reclaimIdlePool(generation: number): Promise<boolean>;
  /**
   * THE FLIGHT SEAL, BEFORE ANYTHING MAY RESTART COMFYUI (Visualize v2,
   * plan C2). After every job this loop ran, whether it settled or threw,
   * seal the job's prompt (ComfyUI's history timestamps and its log ring's
   * load lines, lib/lab/lab-flight-seal-server.ts) and wait for every seal in
   * flight; with nothing to claim, wait for them before the idle return. The
   * idle return to studio and the next job's memory-policy switch both
   * restart ComfyUI, and a restart empties both sources. Bounded, never
   * throws: it can delay the loop, never break it.
   */
  sealFlights(job: JobRecord | null): Promise<void>;
}

const GPU_WORKER_ITERATION_DEPENDENCIES: GpuWorkerIterationDependencies = {
  reconcile: reconcileGpuAdmissions,
  vramClaimable,
  reclaimHeldPool: (generation) => reclaimHeldPool(() => {
    if (currentWorkerGeneration(WORKER_NAME) !== generation) {
      throw new Error("The GPU worker generation was superseded during the claim-hold reclaim.");
    }
  }),
  claim: claimNextGpuJob,
  listActive: listActiveGpuJobs,
  quarantinePausedJob: quarantinePausedPublicAlphaJob,
  run: runGpuJob,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  deadLetter: telemetryDeadLetter,
  /* The job is read again INSIDE the seal's guard: a corrupt ledger row must not throw into the loop. */
  sealFlights: (job) => settleFlightSeals(
    () => (job ? [getJob(job.id)?.promptId ?? job.promptId ?? null] : []),
    { deadLetter: telemetryDeadLetter },
  ),
  settleIdleMemoryPolicy: (generation) => settleIdleComfyMemoryPolicy(generation, {
    owner: moduleOwner,
    /* The generation fence: a superseded loop never restarts ComfyUI. */
    assertLive: () => {
      if (currentWorkerGeneration(WORKER_NAME) !== generation) {
        throw new Error("The GPU worker generation was superseded during the memory-mode return.");
      }
    },
  }),
  reclaimIdlePool: async (generation) => (await reclaimIdlePoolAtOomEdge(generation, {
    owner: moduleOwner,
    /* The same fence: a superseded loop releases and restarts nothing. */
    assertLive: () => {
      if (currentWorkerGeneration(WORKER_NAME) !== generation) {
        throw new Error("The GPU worker generation was superseded during the idle reclaim.");
      }
    },
  })).kind === "reclaimed",
};

function pausedPublicAlphaRecoveryMessage(job: JobRecord): string | null {
  if (workerCrossedSubmissionBoundary(job)) return null;
  if (
    job.kind === "render-stage"
    && job.stage === "keyframe"
    && !UNPACKAGED_GENERATION_ENABLED
  ) {
    return UNPACKAGED_GENERATION_PAUSED_MESSAGE;
  }
  if (
    (
      (job.kind === "render-stage" && job.stage === "clip" && !isReferenceRenderJob(job))
      || job.kind === "render-chain"
    )
    && !PUBLIC_ALPHA_LEGACY_MOTION_ENABLED
  ) {
    return PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE;
  }
  return null;
}

async function quarantinePausedPublicAlphaJob(
  job: JobRecord,
  generation: number,
  message: string,
): Promise<boolean> {
  const latest = getJob(job.id);
  if (!latest || workerCrossedSubmissionBoundary(latest)) return false;
  const strictFence: StrictJobWriteFence = {
    workerName: WORKER_NAME,
    owner: moduleOwner,
    generation,
  };
  if (job.shotId) {
    await markRenderFailedServer(
      job.projectId,
      job.shotId,
      job.id,
      message,
      job.id,
    ).catch(() => undefined);
  }
  return Boolean(updateJobStrict(
    job.id,
    {
      status: "stopped",
      lastError: message,
      finishedAt: now(),
    },
    strictFence,
  ));
}

export async function runGpuWorkerIteration(
  generation: number,
  dependencyOverrides: Partial<GpuWorkerIterationDependencies> = {},
): Promise<"worked" | "waiting" | "idle"> {
  const dependencies = {
    ...GPU_WORKER_ITERATION_DEPENDENCIES,
    ...dependencyOverrides,
  };
  try {
    await dependencies.reconcile(generation);
  } catch (error) {
    dependencies.deadLetter("gpu.admission-reconcile", error);
  }

  let claimable = true;
  try {
    claimable = await dependencies.vramClaimable();
  } catch (error) {
    dependencies.deadLetter("gpu-worker.vram-claimable", error);
    await dependencies.wait(1_000);
    return "waiting";
  }
  if (!claimable) {
    // A VRAM refuse or incomplete Qwen unload is still on the card. Claiming
    // the next still or clip is the 2026-09-06 freeze: 70ms after the refuse,
    // then LTX on top of 20GB leftover. Wait; do not fail-and-claim-next.
    // On the Spark a hold ComfyUI's own pool keeps up is reclaimed once by an
    // empty restart in place (`reclaimHeldPool`); the next read decides.
    try {
      if (await dependencies.reclaimHeldPool(generation)) return "waiting";
    } catch (error) {
      dependencies.deadLetter("gpu-worker.reclaim-held-pool", error);
    }
    await dependencies.wait(2_000);
    return "waiting";
  }

  let job: JobRecord | null;
  try {
    job = dependencies.claim({
      workerName: WORKER_NAME,
      owner: moduleOwner,
      generation,
      leaseMs: LEASE_MS,
      // Prefer a job that reuses the model already on the card (#84): a queue
      // fed by more than one producer drains grouped by engine instead of
      // alternating. Ordering only; admission and the slot are untouched.
      preferEngine: residentEngine(),
    });
  } catch (error) {
    dependencies.deadLetter("gpu-worker.claim", error);
    await dependencies.wait(1_000);
    return "waiting";
  }

  if (!job) {
    // A prior process may still hold an unexpired lease. Stay alive until it
    // expires so startup recovery can reclaim it without another request.
    let pendingGpuWork: boolean;
    try {
      pendingGpuWork = dependencies.listActive().some(
        (candidate) => candidate.jobClass === "gpu",
      );
    } catch (error) {
      dependencies.deadLetter("gpu-worker.list-active", error);
      await dependencies.wait(1_000);
      return "waiting";
    }
    if (!pendingGpuWork) {
      const { directorProofWorkReady } = await import("@/lib/director/proof-authorization-server");
      if (directorProofWorkReady()) {
        await dependencies.wait(1_000);
        return "waiting";
      }
      // Idle: every seal in flight lands before anything may restart ComfyUI
      // (the seal reads what a restart empties). Then return a Cockpit-set d0
      // to studio, or else reclaim an idle pool at the OOM edge. A Run
      // enqueued during either restart found this loop still running, so read
      // the ledger again.
      await dependencies.sealFlights(null);
      if (await dependencies.settleIdleMemoryPolicy(generation)) return "waiting";
      if (await dependencies.reclaimIdlePool(generation)) return "waiting";
      /* r11: the idle point is where the planner a render released is asked back (`restorePlannerAfterRenders`: its own
         idle debounce, the guarded start, a person's Stop honoured). Not awaited: the worker loop never waits on it. */
      (dependencies.restorePlanner ?? defaultRestorePlanner)();
      return "idle";
    }
    await dependencies.wait(1_000);
    return "waiting";
  }

  const pausedRecoveryMessage = pausedPublicAlphaRecoveryMessage(job);
  if (pausedRecoveryMessage) {
    try {
      const quarantined = await dependencies.quarantinePausedJob(
        job,
        generation,
        pausedRecoveryMessage,
      );
      if (quarantined) return "worked";
    } catch (error) {
      dependencies.deadLetter("gpu-worker.public-alpha-quarantine", error);
      await dependencies.wait(1_000);
      return "waiting";
    }
  }

  try {
    await dependencies.run(job, generation);
  } catch (error) {
    // Keep the loop alive. The durable lease/receipt remains the recovery
    // cursor and will be reclaimed after expiry by a later iteration.
    dependencies.deadLetter("gpu-worker.dispatch", error);
    await dependencies.wait(1_000);
  }
  // Settled or failed, the job's prompt is sealed before the loop claims again
  // (the next job may switch ComfyUI's memory mode, which restarts it).
  await dependencies.sealFlights(job);
  return "worked";
}

/**
 * THE SHOT LANE'S MEMORY-POLICY EVIDENCE (2026-09-26). What the guardian read
 * (and any switch it made) is written into the Run's `result.comfyMemoryPolicy`
 * before submission, in the same shape the Workflow Package lane writes, so a
 * clip says which mode it ran under and whether ComfyUI was restarted (or a
 * return skipped) for it. Fenced like every other write of this worker.
 */
export function recordShotEngineEvidence(
  jobId: string,
  prepared: PreparedEngine,
  fence: StrictJobWriteFence,
): boolean {
  const evidence = comfyMemoryPolicyEvidence(prepared);
  if (!evidence) return false;
  return Boolean(mergeJobResultStrict(jobId, { comfyMemoryPolicy: evidence }, fence));
}

/**
 * THE SAME EVIDENCE FOR A REFUSAL. A Run the guardian refused on memory-policy
 * grounds (a BF16 clip it could not put under d0, a switch that failed and
 * was rolled back) records the policy the refusal rested on, and the failed
 * switch with its rollback when one ran, before the worker fails it, as the
 * Workflow Package lane does. False, and nothing written, for any other error
 * or a worker that lost the job.
 */
export function recordShotMemoryPolicyRefusal(
  jobId: string,
  error: unknown,
  fence: StrictJobWriteFence,
): boolean {
  const evidence = comfyMemoryPolicyRefusalEvidence(error);
  if (!evidence) return false;
  return Boolean(mergeJobResultStrict(jobId, { comfyMemoryPolicy: evidence }, fence));
}

function workerCrossedSubmissionBoundary(job: JobRecord | null): boolean {
  if (!job) return false;
  if (isReferenceRenderJob(job)) return crossedReferenceSubmissionBoundary(job);
  if (job.kind === "render-chain") {
    return chainSegmentStates(job).some(
      (state) =>
        !state.done &&
        (state.submission === "submitting" ||
          state.submission === "accepted" ||
          state.submission === "ambiguous" ||
          (state.promptId && state.submission === undefined)),
    );
  }
  const submission = ordinarySubmission(job);
  return Boolean(
    job.promptId &&
      (!submission ||
        submission.phase === "submitting" ||
        submission.phase === "accepted" ||
        submission.phase === "ambiguous"),
  );
}

function workerKnownPromptIds(job: JobRecord | null): string[] {
  if (!job) return [];
  const ids = new Set<string>();
  if (job.promptId) ids.add(job.promptId);
  if (isReferenceRenderJob(job) && crossedReferenceSubmissionBoundary(job)) ids.add(job.id);
  if (job.kind === "render-chain") {
    for (const state of chainSegmentStates(job)) {
      if (state.promptId) ids.add(state.promptId);
    }
  }
  return [...ids];
}

async function runGpuJob(job: JobRecord, generation: number): Promise<void> {
  const fence: JobWriteFence = { owner: moduleOwner, generation };
  const strictFence: StrictJobWriteFence = {
    workerName: WORKER_NAME,
    owner: moduleOwner,
    generation,
  };
  if (job.kind === "forensic-analysis") {
    // A switched-on research contributor's own job (lib/research/server-extensions.ts; none in a public tree): never a
    // case attempt, so never the case runner. The runner takes the same heavy-work lock and guardian itself.
    const research = RESEARCH_GPU_JOB_RUNNERS.find((runner) => runner.resourceType === job.resourceType);
    if (research) {
      await research.run(job, { workerName: WORKER_NAME, owner: moduleOwner, generation, leaseMs: LEASE_MS, heartbeatMs: HEARTBEAT_MS });
      return;
    }
    await runForensicAnalysisJob(job, {
      workerName: WORKER_NAME, owner: moduleOwner, generation,
      leaseMs: LEASE_MS, heartbeatMs: HEARTBEAT_MS,
    });
    return;
  }
  if (job.kind === "riemann-task") {
    // A Riemann Engine task: an owned child process in its own scope. Same strict fence, write-ahead launch intent
    // and reattach-never-relaunch recovery as the forensic runner above (lib/riemann/execution-server.ts).
    await runRiemannTaskJob(job, {
      workerName: WORKER_NAME, owner: moduleOwner, generation,
      leaseMs: LEASE_MS, heartbeatMs: HEARTBEAT_MS,
    });
    return;
  }
  if (job.kind === "workflow-package") {
    // Generic packages own their own receipt/CAS/recovery state machine. They
    // must never flow through shot stage, chain, or project mutation paths.
    await runWorkflowPackageJob(job, {
      workerName: WORKER_NAME,
      owner: moduleOwner,
      generation,
      leaseMs: LEASE_MS,
      heartbeatMs: HEARTBEAT_MS,
      cleanupLeaseMs: CLEANUP_LEASE_MS,
    });
    return;
  }
  if (job.kind === "scene-builder-analysis") {
    await runSceneBuilderAnalysisJob(job, strictFence, {
      leaseMs: LEASE_MS,
      heartbeatMs: HEARTBEAT_MS,
    });
    return;
  }
  if (job.kind === "scene-builder-shot-plan") {
    await runSceneBuilderShotPlanJob(job, strictFence, {
      leaseMs: LEASE_MS,
      heartbeatMs: HEARTBEAT_MS,
    });
    return;
  }
  if (job.kind === "training") {
    // A LoRA training attempt (issue #181): its trainer runs as a process of
    // its own, in a scope of its own; this loop holds the slot and watches it,
    // and a successor re-attaches after a restart. The same one claim loop.
    await runTrainingJob(job, {
      workerName: WORKER_NAME,
      owner: moduleOwner,
      generation,
      leaseMs: LEASE_MS,
    });
    return;
  }
  const referenceJob = isReferenceRenderJob(job);
  let referenceMemory: WorkflowExecutionMemorySession | null = null;
  let referenceMemoryFree: () => Promise<void> = freeIfHeavyResident;
  let referenceMemoryObserve = observePromptForSafeStop;
  let gpuLease: HeavyGpuLease | null = null;
  let gpuLeaseLost = false;
  let jobLeaseWindowMs = LEASE_MS;
  const detached = () => {
    if (gpuLeaseLost) return true;
    if (currentWorkerGeneration(WORKER_NAME) !== generation) {
      // Before POST, exact release is safe. After a durable submission boundary
      // the old generation must STOP renewing but retain the slot; the newly
      // fenced worker atomically reclaims that same job's owner and attaches.
      if (!workerCrossedSubmissionBoundary(getJob(job.id))) gpuLease?.release();
      gpuLeaseLost = true;
      return true;
    }
    return false;
  };

  if (job.kind !== "render-stage" && job.kind !== "render-chain") {
    // Reap path: an orphaned separation row (crashed route) surfaces here via
    // the expired-lease claim; failing it unwedges the queue + unique index.
    updateJob(
      job.id,
      {
        status: "failed",
        lastError:
          job.kind === "audio-separation"
            ? AUDIO_SEPARATION_ORPHAN_ERROR
            : `No worker is registered for GPU job kind ${job.kind}.`,
        finishedAt: now(),
      },
      fence,
    );
    if (job.kind === "audio-separation") {
      const owner =
        typeof job.payload.gpuLeaseOwner === "string"
          ? job.payload.gpuLeaseOwner
          : null;
      // A crashed Demucs route leaves both a leased ledger row and the shared
      // GPU slot. Once the route lease expires, this orphan reaper owns the row;
      // clean/release only the exact durable slot owner, never a successor.
      if (owner && renewLtxSlot(owner, Date.now())) {
        await freeIfHeavyResident();
        releaseLtxSlot(owner);
      }
    }
    return;
  }

  const startedAt = job.startedAt ?? now();
  const runningJob = updateJobStrict(
    job.id,
    {
      status: "running",
      startedAt,
      leaseOwner: moduleOwner,
      workerGeneration: generation,
    },
    strictFence,
  );
  if (!runningJob) return;

  const heartbeat = setInterval(() => {
    /**
     * A heartbeat that cannot extend the lease means this worker no longer owns
     * the job — treat that as detachment immediately.
     *
     * The return value used to be discarded, so a worker whose lease had lapsed
     * kept polling a job a successor would re-claim 30s later. The job then
     * cycled claim -> running -> lapse -> claim forever, `attempts` climbing,
     * `last_error` null, and the receipt never advancing past submitted-graph.
     * Every LTX render was hitting this; the clip rendered correctly and was
     * simply never adopted.
     */
    const extended = heartbeatJob(
      job.id,
      WORKER_NAME,
      moduleOwner,
      generation,
      jobLeaseWindowMs,
    );
    if (!extended) {
      emitTrace({
        source: "ledger",
        kind: "job.lease_lost",
        level: "warn",
        message: `Lease could not be extended for ${job.kind}; detaching worker`,
        projectId: job.projectId,
        shotId: job.shotId,
        jobId: job.id,
        path: ["ledger", "worker-lease", "gpu-worker"],
        meta: { owner: moduleOwner, generation },
      });
      if (!workerCrossedSubmissionBoundary(getJob(job.id))) gpuLease?.release();
      gpuLeaseLost = true;
      return;
    }
    if (currentWorkerGeneration(WORKER_NAME) !== generation) {
      if (!workerCrossedSubmissionBoundary(getJob(job.id))) gpuLease?.release();
      gpuLeaseLost = true;
      return;
    }
    if (gpuLease && !gpuLease.renew(Date.now())) gpuLeaseLost = true;
  }, HEARTBEAT_MS);

  const cleanupAndTerminalize = async (
    patch: Parameters<typeof updateJobStrict>[1],
    cleanup: () => Promise<void>,
  ): Promise<boolean> => {
    if (!gpuLease || detached() || !ownsActiveJobLease(job.id, strictFence)) return false;
    // Keep a successor from reclaiming this same job while `/free` or the final
    // project CAS is in flight. The normal 5s heartbeat uses this wider window
    // until the strict terminal CAS completes.
    jobLeaseWindowMs = CLEANUP_LEASE_MS;
    heartbeatJob(
      job.id,
      WORKER_NAME,
      moduleOwner,
      generation,
      CLEANUP_LEASE_MS,
    );
    if (!gpuLease.renew(Date.now()) || !ownsActiveJobLease(job.id, strictFence)) return false;
    await cleanup();
    if (!gpuLease.renew(Date.now()) || !ownsActiveJobLease(job.id, strictFence)) return false;
    return Boolean(updateJobStrict(job.id, patch, strictFence));
  };

  try {
    // The durable row is already running, so new direct-heavy routes now block.
    // Existing direct work may still own the slot; wait without ever crossing
    // prepareEngine/queue until this job atomically reserves the same mutex.
    for (;;) {
      const reservation = reserveHeavyGpuForWorker(
        job.id,
        `${job.kind === "render-chain" ? "Shot chain" : "Shot render"} · ${job.shotId ?? job.id}`,
        Date.now(),
        `worker:${job.id}:${generation}:${moduleOwner}`,
        strictFence,
      );
      if (reservation.admitted) {
        const queueSafety = await inspectComfyQueueSafety(
          workerKnownPromptIds(getJob(job.id)),
        );
        if (queueSafety.safe) {
          gpuLease = reservation.lease;
          break;
        }
        reservation.lease.release();
      }
      if (currentWorkerGeneration(WORKER_NAME) !== generation) return;
      const waiting = getJob(job.id);
      if (
        waiting?.stopRequested
        && !referenceJob
        && !workerCrossedSubmissionBoundary(waiting)
      ) {
        await releaseStoppedShot(job, false);
        updateJobStrict(
          job.id,
          { status: "stopped", finishedAt: now() },
          strictFence,
        );
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }

    const assertMemoryLive = (): void => {
      if (detached() || !ownsActiveJobLease(job.id, strictFence)) {
        throw new RenderWorkerDetachedError("The GPU worker lost ownership of execution memory.");
      }
    };
    const memoryCheckpoint = getJob(job.id)?.result.executionMemoryCheckpoint;
    if (referenceJob && currentRuntimePolicy().id === "dgx-spark"
      && (memoryCheckpoint != null || !workerCrossedSubmissionBoundary(getJob(job.id)))) {
      referenceMemory = createWorkflowExecutionMemorySession({
        runId: job.id, evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
        checkpoint: memoryCheckpoint,
        assertLive: assertMemoryLive, now: () => Date.now(),
        persist: (checkpoint) => {
          if (!mergeJobResultStrict(job.id, { executionMemoryCheckpoint: checkpoint }, strictFence)) {
            throw new RenderWorkerDetachedError("The GPU worker lost ownership of execution memory.");
          }
        },
      });
      const acceptedPrompt = getJob(job.id)?.promptId;
      if (acceptedPrompt) await referenceMemory.acceptPrompt(acceptedPrompt);
    }
    const memorySettlement = referenceExecutionMemorySettlement(referenceMemory, {
      assertLive: assertMemoryLive, readTerminalHistory, freeIfHeavyResident, observePrompt: observePromptForSafeStop,
      readExecutedGraphSha256: () => {
        const current = getJob(job.id), snapshot = referenceSnapshot(current);
        if (!snapshot || !current?.promptId) return null;
        const checkpoint = readLtxReferenceSettlementCheckpoint(job.id, current.promptId, snapshot);
        return checkpoint.executed.state === "present" ? checkpoint.executed.graphSha256 : null;
      },
      advisory: (error) => telemetryDeadLetter("render-job-server.executionMemory", error),
    });
    referenceMemoryFree = memorySettlement.freeIfHeavyResident;
    referenceMemoryObserve = memorySettlement.observePrompt ?? observePromptForSafeStop;

    const latestBeforeQueue = getJob(job.id);
    if (latestBeforeQueue?.stopRequested) {
      if (referenceJob) {
        const disposition = await resolveReferenceStopRequest(job, strictFence, { freeIfHeavyResident: referenceMemoryFree, observePrompt: referenceMemoryObserve });
        if (disposition !== "continue") return;
      } else if (!workerCrossedSubmissionBoundary(latestBeforeQueue)) {
        await cleanupAndTerminalize(
          { status: "stopped", finishedAt: now() },
          () => releaseStoppedShot(job),
        );
        return;
      }
      // A non-reference deterministic prompt that crossed `submitting` must
      // continue into recovery below. Its disposition/poller owns cancel +
      // positive observation; an early stop cannot infer rejection from an
      // unavailable/manual raw queue and release a request accepted later.
    }
    const durableReferenceSnapshot = referenceJob ? referenceSnapshot(job) : null;
    if (referenceJob && !durableReferenceSnapshot) {
      throw new Error("The LTX reference job has no valid durable input snapshot.");
    }


    let actualPromptId = latestBeforeQueue?.promptId ?? job.promptId;
    const preparation = referenceJob
      ? referenceParityPreparation(latestBeforeQueue)
      : null;
    let recovery = referenceJob
      ? decideReferenceRecovery({
          ledgerPromptId: actualPromptId,
          parityStatus: preparation?.status ?? null,
        })
      : null;
    if (recovery === "probe-deterministic") {
      let recovered: RenderStatus;
      try {
        recovered = await getRenderStatus(job.id);
      } catch (error) {
        preserveUnknownReferenceSubmissionProbe(
          job,
          `Could not determine whether ComfyUI accepted deterministic prompt ${job.id}: ${renderStageErrorMessage(error)}`,
          strictFence,
        );
        return;
      }
      recovery = decideReferenceRecovery({
        ledgerPromptId: null,
        parityStatus: preparation?.status ?? null,
        deterministicPromptPhase: recovered.phase,
      });
    }
    if (recovery === "ambiguous") {
      preserveUnknownReferenceSubmissionProbe(
        job,
        `LTX reference recovery is ambiguous for ${job.id}: the job crossed the submission boundary, but its deterministic prompt is absent from ComfyUI queue/history. Refusing to queue a duplicate or terminalize an uncertain Run.`,
        strictFence,
      );
      return;
    }
    if (recovery === "attach-deterministic") {
      actualPromptId = job.id;
      if (!updateJobStrict(job.id, { promptId: actualPromptId }, strictFence)) return;
    }
    if (!referenceJob && actualPromptId) {
      const submission = ordinarySubmission(getJob(job.id));
      if (
        submission &&
        (submission.phase === "submitting" || submission.phase === "ambiguous")
      ) {
        const disposition = await deterministicPromptDisposition(
          job,
          submission.promptId,
          strictFence,
          detached,
        );
        if (disposition === "detach") return;
        actualPromptId = submission.promptId;
        if (!persistOrdinarySubmission(
          job,
          actualPromptId,
          "accepted",
          strictFence,
        )) return;
      }
    }
    while (!actualPromptId) {
      if (detached()) return;
      if (!job.shotId || !job.stage) {
        throw new Error("Render-stage job is missing shot/stage metadata.");
      }
      /*
       * THE SYNCHRONOUS LIVENESS RULE, defined once here so both the submission
       * fence and model preparation read the same thing. See `assertLive` on
       * `QueueRenderStageInput` for why preparation needs it at all.
       */
      const assertLive = (): void => {
        if (gpuLeaseLost || detached()) {
          throw new RenderWorkerDetachedError("The GPU worker lost its shared reservation before submission.");
        }
        if (!ownsActiveJobLease(job.id, strictFence)) {
          throw new RenderWorkerDetachedError("The GPU worker lost ownership before submission.");
        }
        if (getJob(job.id)?.stopRequested) {
          throw new Error("Render stopped before submission.");
        }
      };
      try {
        const result = await queueRenderStage({
          projectId: job.projectId,
          shotId: job.shotId,
          stage: job.stage,
          skipFree: job.payload.skipFree === true,
          lane:
            job.payload.lane === "ltx-template-reference"
              ? "ltx-template-reference"
              : undefined,
          trackingPromptId: job.id,
          ...(!referenceJob ? { requestedPromptId: job.id } : {}),
          ...(referenceJob ? { referenceSnapshot: durableReferenceSnapshot! } : {}),
          onSubmitting: (requestedPromptId) => {
            if (!persistOrdinarySubmission(
              job,
              requestedPromptId,
              "submitting",
              strictFence,
            )) {
              throw new Error("The GPU worker lost ownership before submission.");
            }
          },
          onQueued: (comfyPromptId) => {
            const updated = referenceJob
              ? updateJobStrict(job.id, { promptId: comfyPromptId }, strictFence)
              : persistOrdinarySubmission(
                  job,
                  comfyPromptId,
                  "accepted",
                  strictFence,
                );
            if (!updated) {
              throw new ComfyPromptSubmissionAmbiguousError(
                "ComfyUI accepted the prompt, but durable worker ownership was lost.",
                comfyPromptId,
              );
            }
            if (gpuLeaseLost) {
              throw new ComfyPromptSubmissionAmbiguousError(
                "ComfyUI accepted the prompt after the shared GPU reservation was lost.",
                comfyPromptId,
              );
            }
          },
          /*
           * ONE liveness rule, used at two moments. `assertLive` is the whole
           * synchronous test and it is now also handed to `prepareEngine`, which
           * checks it at 25 points while it is unloading and reloading models --
           * the window where a superseded worker used to keep issuing
           * `/free {unload_models:true}` on top of its successor's load.
           *
           * `assertCanSubmit` is that same rule plus the one genuinely async
           * check, re-asserted after the await because the generation can move
           * inside it. Written as a call rather than a second copy: the previous
           * shape repeated the ownership check verbatim above and below the
           * await, which is how one of two copies drifts.
           */
          assertLive,
          assertCanSubmit: async () => {
            assertLive();
            if (referenceJob) await assertReferenceSnapshotCurrent(job);
            assertLive();
          },
          /* The memory mode this clip loads under, and any switch made for it, before submission. */
          onEnginePrepared: (prepared) => {
            recordShotEngineEvidence(job.id, prepared, strictFence);
          },
          ...(referenceJob
            ? {
                onTemplatePrepared: (candidate) => {
                  persistPreparedReferenceParity(job, candidate, strictFence);
                },
                onTemplateSubmitting: (modelVerification) => {
                  persistSubmittingReferenceParity(
                    job,
                    modelVerification,
                    strictFence,
                  );
                },
                onReferenceEnginePrepared: async (candidate) => {
                  await referenceMemory?.startPrepared({
                    profileId: currentRuntimePolicy().id, promptId: job.id,
                    submittedGraphSha256: candidate.receipt.submittedGraphSha256,
                    workload: referenceExecutionMemoryWorkload(candidate),
                  });
                },
                onTemplateAccepted: async (comfyPromptId) => {
                  persistAcceptedReferenceSubmission(job, comfyPromptId, strictFence);
                  await referenceMemory?.acceptPrompt(comfyPromptId);
                },
              }
            : {}),
        });
        actualPromptId = result.promptId;
        const attached = referenceJob
          ? updateJobStrict(job.id, { promptId: actualPromptId }, strictFence)
          : persistOrdinarySubmission(
              job,
              actualPromptId,
              "accepted",
              strictFence,
            );
        if (!attached) return;
      } catch (error) {
        if (referenceJob) throw error;
        const accepted = ordinarySubmission(getJob(job.id));
        if (
          isComfyPromptSubmissionAmbiguousError(error) ||
          accepted?.phase === "accepted"
        ) {
          const candidate =
            (isComfyPromptSubmissionAmbiguousError(error)
              ? error.expectedPromptId
              : null) ?? accepted?.promptId ?? job.id;
          if (!persistOrdinarySubmission(
            job,
            candidate,
            accepted?.phase === "accepted" ? "accepted" : "ambiguous",
            strictFence,
            renderStageErrorMessage(error),
          )) return;
          const disposition = await deterministicPromptDisposition(
            job,
            candidate,
            strictFence,
            detached,
          );
          if (disposition === "detach") return;
          actualPromptId = candidate;
          if (!persistOrdinarySubmission(
            job,
            candidate,
            "accepted",
            strictFence,
          )) return;
          continue;
        }
        throw error;
      }
    }

    // `/prompt` may have accepted just before a process crash prevented the
    // callback/ledger write. Reassert the known returned id (normally the
    // requested deterministic Run UUID) from the durable candidate before
    // polling or settlement; event-key idempotency makes fresh queues a no-op.
    if (referenceJob) {
      persistAcceptedReferenceSubmission(job, actualPromptId, strictFence);
      await referenceMemory?.acceptPrompt(actualPromptId);
    }

    if (
      detached()
      || (referenceJob && !ownsActiveJobLease(job.id, strictFence))
    ) return;

    if (referenceJob) {
      jobLeaseWindowMs = CLEANUP_LEASE_MS;
      await driveReferenceSettlement(
        job,
        actualPromptId,
        strictFence,
        (hooks) => pollPromptToTerminal(job.projectId, job.shotId!, actualPromptId, {
          trackingPromptId: job.id,
          shouldDetach: () =>
            detached()
            || !ownsActiveJobLease(job.id, strictFence),
          shouldStop: () => getJob(job.id)?.stopRequested === true,
          confirmStop: (promptId) =>
            confirmReferencePromptStop(job, promptId, strictFence, { observePrompt: referenceMemoryObserve }),
          persist: false,
          /* A prompt ComfyUI lost settles as lost instead of holding the Run forever. */
          acceptedAbsence: hooks.acceptedAbsence,
        }),
        { ...memorySettlement, wakeSemanticMeasurements: ensureLtxReferenceSemanticMeasurementWorker },
      );
      return;
    }

    const result = await pollAcceptedWorkerPrompt(
      job,
      actualPromptId,
      strictFence,
      detached,
      true,
    );

    if (detached() || !ownsActiveJobLease(job.id, strictFence)) return;

    if (result.phase === "indeterminate") return;

    if (result.phase === "completed") {
      await cleanupAndTerminalize(
        {
          status: "succeeded",
          result: { output: result.output, phase: result.phase },
          finishedAt: now(),
        },
        freeIfHeavyResident,
      );
    } else if (result.phase === "stopped") {
      await cleanupAndTerminalize(
        {
          status: "stopped",
          result: { phase: result.phase },
          finishedAt: now(),
        },
        () => releaseStoppedShot(job),
      );
    } else {
      await cleanupAndTerminalize(
        {
          status: "failed",
          result: { phase: result.phase },
          lastError: result.error ?? "Render failed.",
          finishedAt: now(),
        },
        freeIfHeavyResident,
      );
    }
  } catch (error) {
    const message = renderStageErrorMessage(error);
    if (detached()) {
      return;
    }
    /*
     * A refusal on memory-policy grounds (a BF16 clip the guardian could not
     * put under d0) records the policy it rested on and the switch when one
     * ran, before the Run is failed, as the Workflow Package lane does.
     */
    recordShotMemoryPolicyRefusal(job.id, error, strictFence);
    if (job.shotId && isReferenceRenderJob(job)) {
      if (isComfyPromptSubmissionAmbiguousError(error)) {
        // The POST may already be running under the deterministic job UUID.
        // Preserve ownership state and stop heartbeating; a successor probes
        // queue/history after lease expiry. Never release the shot, unload its
        // model, or turn transport uncertainty into a terminal render verdict.
        preserveAmbiguousReferenceSubmission(job, error, strictFence);
        return;
      }
      const latest = getJob(job.id);
      if (latest?.stopRequested) {
        // `submitting` may already mean the POST crossed the transport boundary.
        // Reuse the cancellation+observation gate; never let a generic catch
        // turn that uncertainty into a release/free.
        await resolveReferenceStopRequest(job, strictFence, { freeIfHeavyResident: referenceMemoryFree, observePrompt: referenceMemoryObserve });
        return;
      }
      if (latest?.promptId) {
        // `/prompt` accepted a known id. Prefer the requested deterministic Run
        // UUID, but if ComfyUI returns another id it is still durable recovery
        // authority. Never terminalize/free a potentially running accepted
        // prompt because the post-acceptance receipt write failed.
        mergeJobResultStrict(
          job.id,
          { submissionReceiptPending: { message } },
          strictFence,
        );
        return;
      }
      if (error instanceof LtxReferenceArtifactIntegrityError) {
        try {
          recordLtxReferenceInputIntegrityFailure({ runId: job.id, error });
        } catch (receiptError) {
          mergeJobResultStrict(
            job.id,
            {
              inputIntegrityReceiptPending: {
                message: renderStageErrorMessage(receiptError),
              },
            },
            strictFence,
          );
          return;
        }
      }
      await failReferenceRender(
        job,
        message,
        { phase: "failed" },
        strictFence,
        "failed",
        referenceMemoryFree,
      );
      return;
    }
    // A crossed deterministic candidate remains nonterminal until queue/history
    // proves its disposition. Never let an unexpected post-boundary exception
    // free under a possibly live prompt.
    if (workerCrossedSubmissionBoundary(getJob(job.id))) return;
    await cleanupAndTerminalize(
      {
        status: "failed",
        lastError: message,
        finishedAt: now(),
      },
      async () => {
        await freeIfHeavyResident();
        if (!job.shotId) return;
        const commit = await commitOwnedRenderPatch(
          job.projectId,
          job.shotId,
          job.id,
          {
            status: "failed",
            stage: "failed",
            error: message,
            promptId: null,
          },
        ).catch(() => null);
        if (commit?.outcome === "applied") {
          await logActivity(job.projectId, "render", `Render failed: ${message}`, "error").catch(
            () => undefined,
          );
        }
      },
    );
  } finally {
    referenceMemory?.dispose();
    clearInterval(heartbeat);
    const latest = getJob(job.id);
    if (
      gpuLease
      && latest
      && ["succeeded", "failed", "stopped"].includes(latest.status)
      && latest.leaseOwner === moduleOwner
      && latest.workerGeneration === generation
    ) {
      gpuLease.release();
    }
  }
}

/**
 * A user-stopped render must not leave the shot durably "rendering" with a
 * promptId pointing at a terminal job — that 409s every future render of the
 * shot. markRenderFailedServer is promptId-guarded, so a newer render is safe.
 */
async function releaseStoppedShot(job: JobRecord, releaseResidency = true): Promise<void> {
  if (releaseResidency) await freeIfHeavyResident();
  if (!job.shotId) return;
  await markRenderFailedServer(
    job.projectId,
    job.shotId,
    job.id,
    "Render stopped.",
    job.id,
  ).catch(() => undefined);
}





/** A reference-only Run freezes the sheet the artist reviewed. Checking its
 * recorded identity before copying prevents replacement bytes becoming a new
 * implicit approval; the frozen copy is checked again before admission. */
async function assertReferenceOnlySheet(project: Project, shot: Shot): Promise<void> {
  const sheet = shot.ingredientsReferenceSheet;
  if (!sheet) throw new RenderStageError("Prepare and review this Shot's reference sheet before generating its video.", 400);
  const invalid = validateShotPatch({ ingredientsReferenceSheet: sheet });
  if (invalid) throw new RenderStageError(invalid, 400);
  const budget = resolveLtxRenderBudget({ pinnedBudgetId: shot.ltxRenderBudgetId, projectBudgetId: project.ltxRenderBudgetId });
  if (budget.id !== "native") throw new RenderStageError("Reference-only Ingredients requires Native output. Review the reference sheet after changing size.", 400);
  const geometry = ltxClipDims(shot.width, shot.height, LTX_RENDER_BUDGETS.native.targetPixels);
  const exact = await readExactLocalArtifactBytes(sheet.ref, { sha256: sheet.sha256, byteLength: sheet.byteLength });
  const metadata = await sharp(exact.bytes, { failOn: "error", limitInputPixels: 40_000_000 }).metadata();
  if (sheet.width !== geometry.width || sheet.height !== geometry.height
    || metadata.width !== geometry.width || metadata.height !== geometry.height
    || (metadata.orientation ?? 1) !== 1) {
    throw new RenderStageError(`Prepare the reference sheet at exactly ${geometry.width}×${geometry.height} for this Shot.`, 400);
  }
}

async function directorClipReplay(input:{projectId:string;shotId:string;stage:RenderStageName;directorAuthorization?:DirectorClipAdmissionAuthorization},startWorker?:()=>void) {
  const authority=input.directorAuthorization;
  if(!authority)return null;
  if(input.stage!=="clip")throw new RenderStageError("A motion authorization cannot render another stage.",409);
  const grant=readDirectorProductionClipAuthorizations(input.projectId).find(row=>row.authorizationId===authority.authorizationId&&row.authorizationSha===authority.authorizationSha);
  if(!grant||grant.shotId!==input.shotId||grant.sourceSha!==authority.sourceSha||grant.proposalSha!==authority.proposalSha||grant.proposalMessageId!==authority.proposalMessageId)throw new RenderStageError("These exact clip inputs are outside the recorded Director authorization.",409);
  const prior=readProductionClipReservation({projectId:input.projectId,authorizationId:authority.authorizationId,requestId:authority.requestId});
  if(prior){
    const job=getJob(prior.runId),saved=job?.payload.directorAuthorization;
    if(!job||job.projectId!==input.projectId||job.shotId!==input.shotId||job.stage!=="clip"||job.payload.lane!=="ltx-template-reference"
      ||stableJsonSha256(saved ?? null)!==stableJsonSha256(authority))throw new RenderStageError(`This request owns Run ${prior.runId}, but its exact admission needs reconciliation. No replacement was admitted.`,409);
    if(job.status==="admitting"){
      await reconcileLtxReferenceAdmissions({list:()=>[job]});
      if(getJob(job.id)?.status==="queued"){
        if(startWorker)startWorker();else ensureGpuJobWorker();
      }
    }
    return {ok:true as const,stage:input.stage,promptId:job.id,jobId:job.id,lane:"ltx-template-reference" as const,
      notice:"This request already owns this exact Run. No additional work or GPU allowance was submitted."};
  }
  if(!grant.remainingNewRuns)throw new RenderStageError("This exact clip authorization has no new-Run allowance. Read-only recovery remains available.",409);
  return null;
}

export async function enqueueRenderStageJob(input: {
  directorAuthorization?: DirectorClipAdmissionAuthorization;
  /** r11: the reviewed proposal's seed choice; the proposal re-read with it must hash to the authorized proposal. */
  directorProposalSeed?: DirectorMotionSeedChoice | null;
  projectId: string;
  shotId: string;
  stage: RenderStageName;
  skipFree?: boolean;
  parentId?: string | null;
  lane?: RenderLane;
}, dependencies: {
  startGpuWorker?: () => void;
  beforePersistShotClaim?: (identity: { jobId: string; projectId: string; shotId: string }) => void | Promise<void>;
  /** Trusted qualification hook; browser/API callers can never supply this. */
  createLtxReferenceRunEvidence?: (
    current: ServerOwnedLtxReferenceCurrentRun,
  ) => LtxReferenceQueueIntentEvidence | Promise<LtxReferenceQueueIntentEvidence>;
} = {}): Promise<{
  ok: true;
  stage: RenderStageName;
  promptId: string;
  jobId: string;
  lane?: RenderLane;
  templateContract?: LtxReferenceGraphContract;
  notice?: string;
}> {
  const replay=await directorClipReplay(input,dependencies.startGpuWorker);
  if(replay)return replay;
  if (input.stage === "keyframe" && !UNPACKAGED_GENERATION_ENABLED) {
    throw new RenderStageError(UNPACKAGED_GENERATION_PAUSED_MESSAGE, 409);
  }
  const project = await getProject(input.projectId);
  if (!project) {
    throw new RenderStageError("Project not found.", 404);
  }
  const shot = project.shots.find((s) => s.id === input.shotId);
  if (!shot) {
    throw new RenderStageError("Shot not found.", 404);
  }
  if (
    input.stage === "clip"
    && !PUBLIC_ALPHA_LEGACY_MOTION_ENABLED
    && (
      shot.method === "lipsync"
      || resolveMotionEngine(shot.motionEngine, shot.durationSeconds) !== "ltx"
    )
  ) {
    throw new RenderStageError(
      PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
      409,
    );
  }
  if (shot.promptId && (shot.status === "queued" || shot.status === "rendering")) {
    const existing=await directorClipReplay(input,dependencies.startGpuWorker);
    if(existing)return existing;
    throw new RenderStageError("This shot is already rendering.", 409);
  }
  let directorMotionProposal:DirectorMotionTestProposal|null=null;
  if(input.directorAuthorization){
    directorMotionProposal=await readDirectorMotionTestProposal(project,shot.id,input.directorProposalSeed ?? null);
    if(directorMotionProposal.sourceSha!==input.directorAuthorization.sourceSha||directorMotionProposal.proposalSha!==input.directorAuthorization.proposalSha)throw new RenderStageError("The approved motion-test inputs changed. No Run was created.",409);
  }
  const hardwareProfileId = currentRuntimePolicy().id;
  const packageId = resolveRunLtxPackageId({
    shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId, projectWeights: project.ltxModelWeights,
  });
  const retirementReason = ltxPackageRetirementReason(packageId);
  if (input.stage === "clip" && retirementReason) {
    throw new RenderStageError(retirementReason, 409);
  }
  // A Spark-only pin on another machine refuses here, before staging, claims
  // or worker startup, so the worker never unloads toward a floor it cannot meet.
  const hardwareRefusal = ltxPackageHardwareRefusal(packageId, hardwareProfileId);
  if (input.stage === "clip" && hardwareRefusal) {
    throw new RenderStageError(hardwareRefusal, 409);
  }
  /*
   * CINEMAGRAPH'S TRIGGER IS THE ARTIST'S WORDS (2026-09-14). The LoRA reads
   * CINEMAGRAPH_MOTION in the positive prompt; nothing appends it at queue
   * time, so a Cinemagraph clip whose motion words lack it is refused here.
   */
  if (input.stage === "clip" && ltxPackageLane(packageId) === LTX_CINEMAGRAPH_PACKAGE_ID && !resolvedLtxMotionPrompt(shot).includes(LTX25_CINEMAGRAPH_TRIGGER)) {
    throw new RenderStageError(`Cinemagraph needs ${LTX25_CINEMAGRAPH_TRIGGER} in the motion words, with what moves and what stays still. Add it to the motion prompt and render again.`, 409);
  }
  const referenceOnly = ltxPackageUsesReferenceOnly(packageId);
  const promptError = validatePromptText(input.stage === "clip" ? resolvedLtxMotionPrompt(shot) : shot.prompt, "executable");
  if (promptError) {
    throw new RenderStageError(promptError, 400);
  }

  // Recovery is server-owned: UI, batch, and future callers all converge here.
  // An absent lane can never mean "use the managed LTX builder".
  const recoveryDecision = decideRecoveryRenderLane({
    project,
    shot,
    stage: input.stage,
    requestedLane: input.lane,
  });
  try {
    assertRecoveryRenderLane({
      project,
      shot,
      stage: input.stage,
      requestedLane: recoveryDecision.lane,
    });
  } catch (error) {
    throw new RenderStageError(renderStageErrorMessage(error), 400);
  }

  const referenceLane = recoveryDecision.lane === "ltx-template-reference";
  if (!referenceLane) {
    const composedPromptError = validatePromptText(
      composeShotPrompt(project, shot),
      "executable",
    );
    if (composedPromptError) {
      throw new RenderStageError(`Resolved prompt: ${composedPromptError}`, 400);
    }
  }
  if (referenceLane && input.stage !== "clip") {
    throw new RenderStageError("The LTX template reference lane only renders clips.", 400);
  }
  if (referenceLane && shot.method === "lipsync") {
    throw new RenderStageError("The LTX template reference lane does not support lip-sync shots.", 400);
  }
  /*
   * THE SIZE THE LANE CAN RENDER, refused BEFORE a Run exists (deploy 212, 2026-11-27): a Film at "Native" on the
   * unpinned two-stage lane was admitted by Animate all and failed at once in the worker, three Runs that could never
   * have rendered. The same rule the worker applies (`ltxRenderSizeRefusal`), from the same shot and project fields
   * the Run's snapshot freezes. It names the size and changes neither the size nor the lane.
   */
  if (referenceLane) {
    const budget = resolveLtxRenderBudget({ pinnedBudgetId: shot.ltxRenderBudgetId, projectBudgetId: project.ltxRenderBudgetId });
    const sizeRefusal = ltxRenderSizeRefusal({
      packageId, canvas: { width: shot.width, height: shot.height }, targetPixels: budget.targetPixels,
    });
    if (sizeRefusal) {
      throw new RenderStageError(`The "${budget.label}" size cannot render on this lane. ${sizeRefusal} Nothing was queued.`, 409);
    }
  }
  if (referenceLane && referenceOnly && !shot.ingredientsReferenceSheet) {
    throw new RenderStageError("Prepare and review this Shot's reference sheet before generating its video.", 400);
  }
  /*
   * THE MIRROR OF THE RULE ABOVE. That one refuses a sheet lane with no sheet;
   * this refuses a sheet with no lane to read it.
   *
   * `resolveLtxPackageId` chooses the clip lane from PINS and hardware alone and
   * never looks at what the producer supplied, so the two halves of a Shot can
   * disagree silently. Demonstrated 2026-09-18: a Shot with a reviewed sheet was
   * switched to `ltx25-i2v-two-stage`, which has no sheet input; the change was
   * accepted, the sheet stayed, and the render would have ignored it. The
   * producer would have prepared a sheet at an exact geometry, reviewed it, and
   * got a clip that never read it with nothing saying why.
   *
   * Refused at admission rather than re-routed: the lane decides cost, resolution
   * and output size, and a Shot that silently changed method because a file was
   * attached is the kind of invisible decision this product keeps paying for.
   */
  if (input.stage === "clip") {
    const [unusable] = unusedShotInputs({
      packageId,
      hasReferenceSheet: !!shot.ingredientsReferenceSheet,
    });
    if (unusable) throw new RenderStageError(unusable.message, 400);
    /**
     * A BUILT SHEET MUST STILL SHOW THIS SHOT'S CAST.
     *
     * Building from the cast records who was on it. Re-casting afterwards leaves
     * a sheet showing people the shot no longer has and missing people it does,
     * and the adapter "does not reproduce identities that are absent from the
     * supplied sheet" — so the render would quietly drop the new character.
     *
     * Scoped to sheets this product BUILT. An uploaded sheet carries no recorded
     * cast and is the producer's own artefact; refusing it here would break
     * hand-laid sheets, which are legitimate and are the only way to put more
     * than one character on a page today.
     */
    const drift = referenceSheetCastDrift(
      shot.ingredientsReferenceSheet,
      shotCastCharacterIds(shot),
    );
    if (drift) throw new RenderStageError(drift, 400);
  }
  if (referenceLane && referenceOnly) await assertReferenceOnlySheet(project, shot);
  if (referenceLane && !referenceOnly && !shot.keyframe) {
    /**
     * A shot that continues from the previous frame does not need a keyframe of
     * its own — that IS the feature. This gate demanded one anyway, and it sits
     * twenty lines above `prepareJourneyReference`, which supplies exactly the
     * reference the gate was insisting on. So "extend the scene" was refused at
     * admission and the handoff code below could never run for the case it was
     * written for.
     *
     * The two ways to have no reference are now distinguished, because they need
     * different actions from the producer: a shot set to continue has to wait for
     * the shot in front of it to have a clip; a shot that is not set to continue
     * needs a keyframe.
     */
    const continues = shouldUseJourneyHandoff(project, shot);
    const predecessor = continues ? journeyPredecessor(project, shot) : null;
    if (!continues) {
      throw new RenderStageError(
        "Generate the keyframe first, then run the LTX template reference lane.",
        400,
      );
    }
    if (!predecessor) {
      throw new RenderStageError(
        "This shot continues from the previous frame, so it needs the shot before it in the same scene to have a rendered clip. Render that one first, or give this shot its own keyframe.",
        400,
      );
    }
  }
  const referencePrompt = referenceLane ? resolvedLtxMotionPrompt(shot) : null;
  if (referencePrompt) {
    /*
     * A COMPOSED IMAGE PROMPT MUST NEVER REACH THE CLIP LANE.
     *
     * `resolvedLtxMotionPrompt` falls back to `Shot.prompt` when the motion text
     * is empty, which is correct while that field holds prose -- and a disaster
     * when it holds the style library's `[Tags]/[Target]/[Design]/[Style]`
     * format, which is addressed to the still lane and names no action. This
     * repo already records the cost: nine shots rendered from the keyframe
     * prompt, and the joint-audio graph read it ALOUD. The producer found it by
     * listening.
     *
     * Refused at admission rather than fixed at the writer alone, because the
     * writer is one caller and this fallback is one empty field away from every
     * caller there will ever be.
     */
    const composedRefusal = motionPromptRefusal(referencePrompt);
    if (composedRefusal) throw new RenderStageError(composedRefusal, 400);
    const referencePromptError = validatePromptText(referencePrompt, "executable");
    if (referencePromptError) throw new RenderStageError(referencePromptError, 400);
  }
  /**
   * The two-part prompt a reference-sheet package submits, composed ONCE here.
   *
   * Composed at admission, not at render: the receipt reconstructs expected
   * bindings from the durable snapshot and may not read live project state, and
   * this text is assembled from `castDescriptors` / `locationDescriptors` —
   * mutable library snapshots. Frozen, both sides agree; re-derived at render, a
   * producer re-casting mid-flight would fail a correct Run.
   *
   * Null for the sovereign lane, which binds the authored prompt unchanged.
   */
  const referenceComposedPrompt = referenceLane && referencePrompt
    && ltxPackageUsesReferenceSheet(
      resolveRunLtxPackageId({
        shotPackageId: shot.ltxPackageId,
        projectPackageId: project.ltxPackageId,
        projectWeights: project.ltxModelWeights,
      }),
    )
    ? frozenSheetPrompt(project, shot, referencePrompt)
    : null;
  if (referenceComposedPrompt) {
    /**
     * Validated deliberately, and it can REFUSE a Shot today's lane admits.
     *
     * The composed text is what the graph receives, so it is what the 2,000
     * character limit has to hold: a long shot prompt plus several panel
     * descriptions can exceed it where the authored prompt alone did not. The
     * alternative — binding text the contract cannot validate — would surface
     * later as an opaque snapshot parse failure instead of a message naming the
     * limit, and `parseBindings` would reject it anyway.
     */
    const composedError = validatePromptText(referenceComposedPrompt, "executable");
    if (composedError) {
      throw new RenderStageError(
        `This lane submits the reference-sheet prompt built from the Shot's cast and location, and that composed text is not valid: ${composedError} Shorten the shot prompt, or shorten a cast or location description.`,
        400,
      );
    }
  }
  let frozenReferenceSnapshot: LtxReferenceJobSnapshotV3 | null = null;
  let frozenReferenceArtifact: ComfyRef | null = null;
  let frozenMsrInputs: Awaited<ReturnType<typeof freezeLtxMsrInputs>> | null = null;
  /* The bridge lane's closing frame, promoted beside the opening one (#172). */
  let frozenEndKeyframe: ComfyRef | null = null;
  /* Which shot that closing frame came from, and its live keyframe then: what makes a retaken landing stale the take. */
  let bridgeEndSource: LtxReferenceBridgeEndSource | null = null;
  let frozenAudioSlice: LtxReferenceAudioSlice | null = null;
  const referenceRunId = referenceLane ? randomUUID() : null;
  const referenceRecordedAt = referenceLane ? now() : null;
  if (referenceLane) {
    try {
      const promptAuthorship = await resolvePromptAuthorshipEvidence(
        project.id,
        shot.motionPrompt?.trim()
          // Resolve the submitted motion bytes with their actual accepted
          // pointer; clearing it invents Exact evidence and makes the unchanged
          // Guided Shot fail its own admission comparison.
          ? { id: shot.id, prompt: referencePrompt!, promptAuthorship: shot.promptAuthorship }
          : shot,
      );
      const journey = referenceOnly ? null : await prepareJourneyReference(project, shot);
      // `prepareJourneyReference` falls back to null on failure, and its own log
      // line says the render proceeds "using the shot's own keyframe". For a
      // continuation shot there may not be one — the gate above now admits it
      // precisely because the handoff was going to provide the reference. Assert
      // rather than let `shot.keyframe!` hand a null into the compiler, where it
      // would surface as an unrelated failure much further downstream.
      if (!referenceOnly && !journey && !shot.keyframe) {
        throw new RenderStageError(
          "The handoff from the previous shot's final frame could not be prepared, and this shot has no keyframe to fall back to. Check the previous shot's clip, or give this shot its own keyframe.",
          409,
        );
      }
      const referenceSourceRef = referenceOnly ? shot.ingredientsReferenceSheet!.ref : journey
        ? inputImageNameToRef(journey.refName)
        : shot.keyframe!;
      // ONE accepted shape, and it is the shot's own.
      //
      // `LTXVImgToVideoInplace` center-crops whatever it is given to the latent's
      // aspect, inside the node, silently. Measured 2026-08-16: a 768x960 portrait
      // panel into a 960x512 latent lost 57.3% of its height and every frame of the
      // resulting take began at the subject's upper lip. Face similarity to the
      // conditioning image ran 0.896 -> 0.083 across the take; the same shot with
      // an aspect-matched start frame ran 0.908 -> 0.581 at the SAME strength.
      //
      // So this refuses off-aspect start frames rather than reframing them behind
      // the producer's back. A silent crop is not a smaller failure than a refusal —
      // it is the same failure with the evidence removed. The tolerance is the /32
      // quantisation residual only (see `clip-dims.ts`), which no keyframe can avoid
      // and which costs at most 5.2%.
      if (!referenceOnly) await assertLtxReferenceStartFrameShape(project, shot, referenceSourceRef);
      const journeyPrevShot = journey
        ? project.shots.find((candidate) => candidate.id === journey.prevShotId) ?? null
        : null;
      const referenceSourceAuthority = referenceOnly ? { kind: "shot-reference-sheet" as const } : journey && journeyPrevShot?.clip
        ? {
            kind: "previous-final-frame" as const,
            prevShotId: journey.prevShotId,
            /*
             * Always "handoff" since 2026-08-21. The adaptive re-ground that
             * could make this "handoff-reground" was deleted: its thresholds
             * were a WAN eight-hop chain population split, and its flag had been
             * false since it shipped.
             *
             * The KEY and BOTH union members stay. `handoffSource` sits inside a
             * `hasExactKeys` parser (ltx-reference-snapshot.ts:359) and accepts
             * "handoff-reground" at :365, so a snapshot stored while the writer
             * existed must still parse. Writers die; readers do not.
             */
            handoffSource: "handoff" as const,
            // The clip the handoff frame came from. The frame itself is
            // re-extracted every attempt, so IT cannot be the drift anchor; the
            // predecessor's clip can, and a re-render of the shot in front is
            // exactly the change this Run needs to notice.
            prevClip: { ...journeyPrevShot.clip },
          }
        : { kind: "shot-keyframe" as const };
      if (journey) {
        const prevLabel =
          project.shots.find((candidate) => candidate.id === journey.prevShotId)?.label
          ?? "previous shot";
        await logActivity(
          project.id,
          "render",
          `Journey handoff · freezing final frame from “${prevLabel}” for guarded LTX reference · ${shot.label}`,
          "info",
          shot.id,
        );
      }
      const sourceKeyframeIdentity = await identifyLocalArtifact(referenceSourceRef);
      const frozenName = await promoteToInput(
        referenceSourceRef,
        `ltx_reference_${referenceRunId}`,
      );
      const frozenParts = frozenName.split("/");
      const frozenKeyframe: ComfyRef = {
        filename: frozenParts.pop()!,
        subfolder: frozenParts.join("/"),
        type: "input",
      };
      frozenReferenceArtifact = frozenKeyframe;
      const workflowPackageId = resolveRunLtxPackageId({
        shotPackageId: shot.ltxPackageId,
        projectPackageId: project.ltxPackageId,
        projectWeights: project.ltxModelWeights,
      });
      if (ltxPackageUsesMsrReferences(workflowPackageId)) {
        frozenMsrInputs = await freezeLtxMsrInputs(referenceRunId!, project, shot);
      }
      /*
       * THE TRAINED ADAPTER, frozen into the Run's evidence (2026-11-20, #181 Phase 9).
       *
       * The adapter lane renders exactly the adapter the shot's Film words were composed for
       * (`draftInstructions.adapter`, decided once by `filmShotAdapterLane`), never one looked up afresh: those words
       * name the person by ITS trigger. The registry is mutable, so it is read once here and the bytes frozen; the
       * compile and the receipt read this evidence, and the drift check holds the Run to it. Refused, with a sentence
       * the artist can act on, when the shot has no recorded adapter, when the adapter is no longer available
       * (retired, revoked or replaced), or when the words no longer carry its trigger. Nothing is added to the words.
       */
      let frozenAdapter: LtxReferenceAdapterEvidence | null = null;
      if (ltxPackageBindsAdapter(workflowPackageId)) {
        const recorded = filmShotRecordedAdapter(shot);
        if (!recorded) {
          throw new Error(`“${shot.label}” is on the trained-adapter lane, but its motion words were not composed for a trained adapter. Propose the shot again so the Director composes them, or render it on the two-stage lane.`);
        }
        const refusal = filmRecordedAdapterRefusal(recorded);
        if (refusal) {
          throw new Error(`${refusal} “${shot.label}”'s motion words name ${recorded.subject} by “${recorded.trigger}”, so the shot is not rendered without that adapter. Propose the shot again.`);
        }
        if (!promptCarriesTrigger(referencePrompt!, recorded.trigger)) {
          throw new Error(`“${shot.label}”'s motion words no longer carry “${recorded.trigger}”, the trigger ${recorded.subject}'s adapter answers to. Propose the shot again; nothing adds it at queue time.`);
        }
        const live = readAdapter(recorded.sha256)!;
        frozenAdapter = {
          role: LTX25_SHOT_ADAPTER_ROLE,
          sha256: live.sha256,
          byteLength: live.byteLength,
          loraName: adapterLoraName(live.sha256),
          strength: recorded.strength,
          subject: live.subject,
          trigger: live.trigger,
          state: "available",
          engineFamily: LTX25_SHOT_ADAPTER_ENGINE_FAMILY,
        };
        await logActivity(
          project.id,
          "render",
          `Trained adapter · this take renders with ${filmShotAdapterLine(recorded)} · ${shot.label}`,
          "info",
          shot.id,
        );
      } else {
        /* Words that name a person by a trigger, on a lane that loads no adapter, would hand the model a word it never learned. */
        const recorded = filmShotRecordedAdapter(shot);
        if (recorded && promptCarriesTrigger(referencePrompt!, recorded.trigger)) {
          throw new Error(`“${shot.label}”'s motion words name ${recorded.subject} by “${recorded.trigger}”, the trigger of ${recorded.subject}'s adapter, but the shot is not on the trained-adapter lane. Refresh the shots from the board.`);
        }
      }
      /*
       * THE END FRAME, frozen beside the opening one (#172).
       *
       * The bridge lane conditions on BOTH endpoints, and its end frame is the
       * next shot's keyframe. It is promoted to an input copy here for exactly
       * the reason the opening frame is: the bytes must not move under a Run,
       * and the receipt reconstructs the locator from the snapshot rather than
       * from live project state, which can change between admission and render.
       *
       * Refused at admission when there is none. The template's LoadImage#1200
       * carries an empty filename, and ComfyUI answers an empty filename by
       * trying to open the input DIRECTORY — so a missing successor has to stop
       * the Run here, with a sentence a producer can act on, rather than fail on
       * the card after the GPU has been claimed.
       */
      if (ltxPackageBindsEndImage(workflowPackageId)) {
        const successor = journeySuccessor(project, shot);
        if (!successor?.keyframe) {
          throw new Error(
            `“${shot.label}” is set to bridge into the next shot, but there is nothing to land on. `
            + "A bridge needs a following shot in the same scene that already has a keyframe — either "
            + "this is the last shot of its scene, or the next shot has not been keyframed yet. "
            + "A scene boundary is a hard cut and is never bridged.",
          );
        }
        /*
         * NOR ONTO A LANDING EDITED FROM AN EARLIER STILL OF THIS SHOT (review
         * of 82b624d5). A derived landing's still is an edit of this shot's
         * still (§8bw); redrawing this shot clears its clip, and every clip
         * path but the render batch's own wait admitted the bridge again onto
         * the stale edit, which carries every other difference between the
         * two pictures as a dissolve. The batch, the stills verb and readiness
         * all read `landingStillOpeningChange`; now this admission does too.
         */
        const landingStale = landingStillOpeningChange(project, successor);
        if (landingStale) {
          throw new Error(
            `“${shot.label}” is set to bridge into “${successor.label}”, whose still is out of date: ${landingStale} `
            + "Draw that still again first (a set piece's landing is bound again from this shot's still as it is drawn); "
            + "a bridge onto it now would carry every other difference between the two pictures as a dissolve.",
          );
        }
        /*
         * Logged for the same reason the journey handoff logs its freeze: a
         * producer watching the ledger should see WHICH picture this take was
         * told to land on. The first live run of this lane failed with the shot
         * untouched and nothing written anywhere, and the absence of this line
         * is what made that a log hunt instead of a read.
         */
        await logActivity(
          project.id,
          "render",
          `Bridge · this take will end on the opening image of “${successor.label}” · ${shot.label}`,
          "info",
          shot.id,
        );
        const endName = await promoteToInput(
          successor.keyframe,
          `ltx_reference_end_${referenceRunId}`,
        );
        const endParts = endName.split("/");
        frozenEndKeyframe = {
          filename: endParts.pop()!,
          subfolder: endParts.join("/"),
          type: "input",
        };
        bridgeEndSource = { shotId: successor.id, keyframe: { ...successor.keyframe } };
      }
      /*
       * THE SONG, frozen beside the opening frame (`ltx25-a2v`).
       *
       * Three refusals here rather than on the card, because all three produce
       * a plausible-looking clip instead of an error if they are let through:
       *
       *  - NO SONG. LoadAudio#1300 ships with an empty filename and ComfyUI
       *    answers an empty filename by trying to open the input DIRECTORY.
       *    Loud, but after the GPU is claimed.
       *  - NO PLACE ON THE TRACK. `shotSongSlice` is the timeline's own rule,
       *    so this only happens when the shot is not in the cut at all.
       *  - A SLICE THAT OVERRUNS THE SONG. This is the quiet one and the reason
       *    the check is arithmetic rather than a null test.
       *    `TrimAudioDuration.execute` CLAMPS (`end_frame = min(start +
       *    duration*sr, audio_length)`) and never pads, so a slice running past
       *    the end comes back SHORT; `LTXVConcatAVLatent.fit_audio` then
       *    zero-pads it and — its own docstring — leaves "the padded tail
       *    unmasked so the model generates it". The take would end on invented
       *    audio with nothing thrown and nothing logged.
       *
       * The trim LENGTH is not stored: the graph derives it from the frame
       * count at ComfyMathExpression#1302, and `ltx25Frames` is that same rule,
       * so this predicts what will actually be read rather than what was asked
       * for.
       */
      /*
       * A LINE, frozen beside the opening frame in the song's place (§8ck).
       *
       * A shot that speaks a line hears the line and not the song: the lane has
       * one audio input. The track is the line placed at its offset and padded
       * past the take (`composeVoiceLineTrack`), so its slice starts at 0, and
       * the snapshot records WHICH sample by the SHA-256 of the sample itself.
       *
       * A line on a lane that cannot hear it is refused, never ignored: the
       * artist re-pinned the lane or the line was set on another machine, and
       * either way a take rendered without its words would read as a lip-sync
       * failure rather than a configuration one.
       */
      if (shot.voiceLine && !ltxPackageBindsAudio(workflowPackageId)) {
        throw new Error(
          `“${shot.label}” speaks a line, and its lane (${workflowPackageId}) cannot hear one. `
          + "Give it the audio-to-video lane again, or take the line off.",
        );
      }
      if (ltxPackageBindsAudio(workflowPackageId) && shot.voiceLine) {
        const line = shot.voiceLine;
        const voice = await getVoice(line.voiceId);
        if (!voice) throw new Error(`The line for “${shot.label}” is no longer in the Voice Library.`);
        const takeSeconds = shotTakeSeconds(shot);
        const refusal = voiceLineTimingRefusal({
          shotLabel: shot.label,
          offsetSeconds: line.offsetSeconds,
          lineSeconds: await voiceLineSeconds(voice),
          takeSeconds,
        });
        if (refusal) throw new Error(refusal);
        const sampleIdentity = await identifyLocalArtifact(voice.audio);
        const track = await composeVoiceLineTrack({ voice, offsetSeconds: line.offsetSeconds, takeSeconds, runId: referenceRunId! });
        const trackIdentity = await identifyLocalArtifact(track);
        const trackName = await promoteToInput(track, `ltx_a2v_line_${referenceRunId}`);
        const trackParts = trackName.split("/");
        await logActivity(
          project.id,
          "render",
          `Speak the line · “${voice.text ?? voice.label}” from ${line.offsetSeconds.toFixed(2)}s · ${shot.label}`,
          "info",
          shot.id,
        );
        frozenAudioSlice = {
          frozenSong: {
            filename: trackParts.pop()!,
            subfolder: trackParts.join("/"),
            type: "input",
          },
          identity: trackIdentity,
          startSeconds: 0,
          line: { voiceId: voice.id, sha256: sampleIdentity.sha256, offsetSeconds: line.offsetSeconds },
        };
      } else if (ltxPackageBindsAudio(workflowPackageId)) {
        const ordered = [...project.shots].sort((a, b) => a.index - b.index);
        const slice = shotSongSlice(ordered, shot.id);
        /*
         * The take length the GRAPH will read, not the one that was asked for:
         * the frame count is snapped to 8k+1 and ComfyMathExpression#1302
         * derives the trim back out of it. `ltx25Frames` is that same rule.
         */
        const takeSeconds = ltx25Frames(ltx25TakeSeconds(shot.durationSeconds), shot.fps) / shot.fps;
        const refusal = ltxAudioSliceRefusal({
          shotLabel: shot.label, song: project.song, slice, takeSeconds,
        });
        if (refusal) throw new Error(refusal);
        const song = project.song!;
        const songIdentity = await identifyLocalArtifact(song.ref);
        const songName = await promoteToInput(song.ref, `ltx_a2v_song_${referenceRunId}`);
        const songParts = songName.split("/");
        /*
         * Logged like the bridge's landing frame, and for the same reason: a
         * producer reading the ledger should be able to see WHICH seconds of
         * WHICH track this take was generated against, without opening a
         * receipt.
         */
        await logActivity(
          project.id,
          "render",
          `Cut to the song · “${song.name}” ${slice!.start.toFixed(2)}s–${(slice!.start + takeSeconds).toFixed(2)}s · ${shot.label}`,
          "info",
          shot.id,
        );
        frozenAudioSlice = {
          frozenSong: {
            filename: songParts.pop()!,
            subfolder: songParts.join("/"),
            type: "input",
          },
          identity: songIdentity,
          startSeconds: slice!.start,
        };
      }
      const currentRun: ServerOwnedLtxReferenceCurrentRun = {
        // Admission and compilation must agree on the package or the preparation
        // check rejects the Run as conflicting with admitted intent. Both sides
        // call resolveLtxPackageId over the same shot/project state — this
        // hardcoded LTX_PACKAGE_ID while the comment already claimed otherwise,
        // so a pinned Shot died on "the LTX preparation Recipe conflicts with
        // admitted intent".
        workflowPackageId,
        ...(frozenMsrInputs ? { msrInputs: frozenMsrInputs } : {}),
        ...(frozenAdapter ? { adapter: frozenAdapter } : {}),
        runId: referenceRunId!,
        recordedAt: referenceRecordedAt!,
        projectId: project.id,
        shotId: shot.id,
        prompt: referencePrompt!,
        ...(referenceComposedPrompt ? { composedPrompt: referenceComposedPrompt } : {}),
        referenceImage: frozenKeyframe.subfolder
          ? `${frozenKeyframe.subfolder}/${frozenKeyframe.filename}`
          : frozenKeyframe.filename,
        /* An authorized Director take runs with its reviewed proposal's seed (r11: a new variation's own seed). */
        seed: directorMotionProposal?.source.execution.seed ?? motionSeedOf(shot),
        outputPrefix: ltxReferenceOutputPrefix(project, shot),
        frozenReferenceSha256: sourceKeyframeIdentity.sha256,
        frozenReferenceByteLength: sourceKeyframeIdentity.byteLength,
        promptAuthorship,
      };
      const runEvidence = dependencies.createLtxReferenceRunEvidence
        ? await dependencies.createLtxReferenceRunEvidence(currentRun)
        : createServerOwnedLtxReferenceChaosIntent({
            current: currentRun,
          });
      // Qualification is part of admission, not an eventual worker concern.
      // Resolve the persisted baseline before any Run, receipt, or Shot claim
      // exists; the worker repeats this check to catch later ledger changes.
      assertLtxReferenceExperimentBaselineCurrent(runEvidence);
      frozenReferenceSnapshot = createLtxReferenceJobSnapshot(
        project,
        /* An authorized Director take freezes its reviewed proposal's seed (r11), every other field is the Shot's own. */
        directorMotionProposal ? { ...shot, motionSeed: directorMotionProposal.source.execution.seed } : shot,
        sourceKeyframeIdentity,
        frozenKeyframe,
        runEvidence,
        referenceSourceAuthority,
        referenceSourceRef,
        referenceComposedPrompt,
        frozenMsrInputs?.subjects.map(subject => subject.frozen.filename) ?? null,
        frozenEndKeyframe,
        frozenAudioSlice,
        bridgeEndSource,
      );
      /* r11: a seed the artist's authorized proposal chose is recorded as such, so it is not read as drift from the Shot's own. */
      const proposalSeed = directorMotionProposal?.seedChoice;
      if (proposalSeed) frozenReferenceSnapshot = { ...frozenReferenceSnapshot, directorSeed: { choice: proposalSeed.choice, seed: proposalSeed.seed } };
      await assertLtxReferenceArtifactIdentity(
        frozenReferenceSnapshot,
        frozenReferenceSnapshot.frozenKeyframe,
        "The frozen LTX input keyframe",
      );
    } catch (error) {
      if (frozenReferenceArtifact) {
        await removeInputFile(frozenReferenceArtifact);
      }
      for (const subject of frozenMsrInputs?.subjects ?? []) await removeInputFile(subject.frozen);
      throw new RenderStageError(
        `The LTX reference Run could not be frozen and evidenced at enqueue: ${renderStageErrorMessage(error)}`,
        409,
      );
    }
  }

  /*
   * Three locals stood here — `isLipsync`, `isLtx` and `chainSeconds` — computed
   * on every enqueue and read by nothing. They were the inputs to the chain
   * planner, which was deleted with the WAN segment worker; `tsconfig.json` sets
   * `strict` but not `noUnusedLocals`, which is why they still compiled.
   *
   * `chainSeconds` called `lipsyncTargetSeconds`, so it also kept a whole
   * lip-sync timing helper alive for an answer nobody consumed.
   */
  /*
   * Nothing chains any more, so nothing plans a chain.
   *
   * The chain existed because 2.3's take was a fixed length: anything longer
   * had to be rendered in segments and concatenated, which is what made eyes
   * drift by the last hop. 2.5 declares duration as a real slot and reaches the
   * RoPE horizon in one take, so the LTX arm was already excluded here. The two
   * arms that remained — lip-sync on WAN S2V and motion on WAN TI2V — lost their
   * worker and their templates in the 2.3 purge (2026-08-18), and
   * `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED` had already closed their admission.
   *
   * Keeping the chain-job writer reachable would have been the worse half of a
   * migration: a job row created, queued, and then met by no worker that can run
   * it. Every stage job is now a single-graph Run.
   */
  let job: JobRecord;
  try {
    if(directorMotionProposal&&frozenReferenceSnapshot)assertDirectorMotionTestSnapshot(directorMotionProposal,frozenReferenceSnapshot);
    const {directorAuthorization:_directorAuthorization,directorProposalSeed:_directorProposalSeed,...stageInput}=input;
    job = createRenderStageJob({
      ...(referenceRunId ? { id: referenceRunId } : {}),
      ...stageInput,
      ...(input.directorAuthorization&&directorMotionProposal ? {directorAuthorization:{...input.directorAuthorization,proposal:directorMotionProposal}} : {}),
      sourceSeed: directorMotionProposal?.source.execution.seed ?? motionSeedOf(shot),
      lane: recoveryDecision.lane,
      ...(frozenReferenceSnapshot
        ? { referenceSnapshot: frozenReferenceSnapshot }
        : {}),
    });
  } catch (error) {
    if (frozenReferenceSnapshot) {
      await removeInputFile(frozenReferenceSnapshot.frozenKeyframe);
    }
    for (const subject of frozenMsrInputs?.subjects ?? []) await removeInputFile(subject.frozen);
    /*
     * EVERY input this admission froze is reclaimed when no Run was created.
     *
     * The keyframe and the MSR subjects were always reclaimed; the bridge's
     * closing frame never was, which was a real leak rather than a theoretical
     * one — a failed bridge admission stranded a full-size PNG in ComfyUI's
     * input directory with no Run to ever collect it. The song matters most of
     * the three: it is up to 100 MB (`PROJECT_SONG_MAX_BYTES`) and one copy per
     * failed admission.
     */
    if (frozenEndKeyframe) await removeInputFile(frozenEndKeyframe);
    if (frozenAudioSlice) await removeInputFile(frozenAudioSlice.frozenSong);
    const existing=await directorClipReplay(input,dependencies.startGpuWorker);
    if(existing)return existing;
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") {
      throw new RenderStageError("This shot already has an active render job.", 409);
    }
    if (error instanceof Error && error.message === MAINTENANCE_IN_PROGRESS) {
      throw new RenderStageError(
        "Project maintenance is changing shots right now. Retry when it finishes.",
        409,
      );
    }
    // A producer-fixable refusal, not a fault: the message already names both
    // geometries and the two ways out, so it must reach the panel intact rather
    // than falling through to a 500.
    if (error instanceof LtxReferenceStartFrameShapeError) {
      throw new RenderStageError(error.message, error.status);
    }
    if (
      referenceLane
      && error instanceof Error
      && error.message.startsWith("Could not initialize the guarded LTX Generation Receipt:")
    ) {
      throw new RenderStageError(error.message, 500);
    }
    throw error;
  }

  try {
    recordRenderAttemptSnapshot({ job, project, shot });
  } catch (error) {
    // The intelligence DB is advisory; never block the render queue —
    // but its failures must land in the dead-letter, not vanish.
    telemetryDeadLetter("render-job-server.recordRenderAttemptSnapshot", error);
  }

  const reset = beginStage(shot, input.stage);
  // The generic clip lifecycle clears the active take immediately. The guarded
  // reference lane must keep the last verified take visible until its candidate
  // is itself verified: the adoption CAS then archives this exact clip + Run
  // once, while a failed rerender leaves the prior good output recoverable.
  const preservePriorReferenceTake = referenceLane && input.stage === "clip";
  try {
    await dependencies.beforePersistShotClaim?.({ jobId: job.id, projectId: project.id, shotId: shot.id });
    const claimPatch = {
      stage: reset.stage,
      status: reset.status,
      error: reset.error,
      promptId: job.id,
      // Omitting these fields is stronger than writing the values read above:
      // updateShot acquires the store lock, so a take/keyframe change that wins
      // during enqueue remains intact and later fails snapshot divergence.
      ...(preservePriorReferenceTake
        ? {}
        : {
            keyframe: reset.keyframe,
            clip: reset.clip,
            clipRunId: reset.clipRunId,
            output: reset.output,
          }),
      ...(input.stage === "keyframe" ? { keyframePromptId: null } : {}),
      /* The line remembers this Run, so the export knows the clip it lands is the one that spoke it. */
      ...(frozenReferenceSnapshot?.audioSlice?.line && shot.voiceLine
        ? { voiceLine: voiceLineWithRun(shot.voiceLine, job.id) }
        : {}),
    };
    const claim = referenceLane
      ? await commitLtxReferenceEnqueueClaim(
          project.id,
          shot.id,
          frozenReferenceSnapshot!,
          job.id,
          claimPatch,
        )
      : await commitRenderEnqueueClaim(
          project.id,
          shot.id,
          shot,
          job.id,
          claimPatch,
        );
    const exactReferenceReplay = referenceLane
      && claim.outcome === "busy"
      && claim.shot?.promptId === job.id
      && (claim.shot.status === "queued" || claim.shot.status === "rendering")
      && claim.shot.stage === "clip";
    if (claim.outcome !== "claimed" && !exactReferenceReplay) {
      const message =
        claim.outcome === "missing"
          ? "The shot was deleted while the render was being admitted."
          : claim.outcome === "busy"
            ? "Another Run claimed this shot while the render was being admitted."
            : "The shot changed while the render was being admitted; retry to render the current configuration.";
      if (referenceLane) {
        failLtxReferenceJobAdmission(
          { id: job.id, projectId: project.id, shotId: shot.id },
          message,
        );
      } else {
        updateJob(job.id, {
          status: "failed",
          lastError: message,
          finishedAt: now(),
        });
      }
      throw new RenderStageError(message, claim.outcome === "missing" ? 404 : 409);
    }

    if (referenceLane) {
      const identity = { id: job.id, projectId: project.id, shotId: shot.id };
      const recordedClaim = recordLtxReferenceShotClaim(identity);
      if (!recordedClaim) {
        const message = "The guarded LTX reference Run could not durably prove its shot claim.";
        await failOwnedLtxReferenceClip({
          projectId: project.id,
          shotId: shot.id,
          expectedJobId: job.id,
          error: message,
        });
        const observed = getJob(job.id);
        if (observed?.stopRequested) stopLtxReferenceJobAdmission(identity);
        else failLtxReferenceJobAdmission(identity, message);
        throw new RenderStageError(message, observed?.stopRequested ? 409 : 500);
      }
      const activated = activateLtxReferenceJob(identity);
      const observed = activated ?? getJob(job.id);
      if (
        !observed
        || !["queued", "claimed", "running"].includes(observed.status)
      ) {
        const message = observed?.stopRequested
          ? "The LTX reference Run was stopped during admission."
          : "The guarded LTX reference Run could not complete admission.";
        await failOwnedLtxReferenceClip({
          projectId: project.id,
          shotId: shot.id,
          expectedJobId: job.id,
          error: message,
        });
        if (observed?.stopRequested) stopLtxReferenceJobAdmission(identity);
        else failLtxReferenceJobAdmission(identity, message);
        throw new RenderStageError(message, observed?.stopRequested ? 409 : 500);
      }
    }
  } catch (error) {
    if (!referenceLane) {
      updateJob(job.id, {
        status: "failed",
        lastError: error instanceof Error ? error.message : "Failed to persist render job.",
        finishedAt: now(),
      });
    }
    throw error;
  }

  if (dependencies.startGpuWorker) {
    dependencies.startGpuWorker();
  } else {
    ensureGpuJobWorker();
  }
  return {
    ok: true,
    stage: input.stage,
    promptId: job.id,
    jobId: job.id,
    ...(referenceLane
      ? {
          lane: recoveryDecision.lane,
          templateContract: recoveryDecision.contract,
          notice: recoveryDecision.notice ?? undefined,
        }
      : {}),
  };
}

export async function statusForRenderJob(job: JobRecord): Promise<RenderStatus> {
  if (job.kind !== "render-stage" && job.kind !== "render-chain") {
    return {
      phase: "failed",
      output: null,
      error: `Unsupported job kind ${job.kind}.`,
      queuePosition: -1,
    };
  }

  const activePhase = activeRenderJobPhase(job);
  if (activePhase === "queued") {
    return { phase: "queued", output: null, error: null, queuePosition: -1 };
  }

  if (activePhase === "rendering") {
    // The guarded reference lane is settled only by the durable worker after
    // it verifies ComfyUI history. Browser GET pollers may observe progress,
    // but can never adopt an output or race the parity gate.
    if (isReferenceRenderJob(job)) {
      return { phase: "rendering", output: null, error: null, queuePosition: -1 };
    }
    // Chains track per-segment prompts in their result — the job-level view is
    // simply "rendering" until the stitched clip lands.
    if (job.kind === "render-chain" || !job.promptId || !job.shotId) {
      return { phase: "rendering", output: null, error: null, queuePosition: -1 };
    }
    // Projection only. The durable worker is the sole terminal authority and
    // keeps the shared GPU lease through project adoption + residency cleanup.
    // A browser GET must never race it by terminalizing the job or firing an
    // un-awaited `/free` after a successor has acquired the slot.
    return await getRenderStatus(job.promptId);
  }

  if (job.status === "succeeded") {
    let output = asComfyRef(job.result.output);
    if (!output && job.shotId) {
      const project = await getProject(job.projectId);
      const shot = project?.shots.find((s) => s.id === job.shotId);
      output = job.stage === "clip" ? shot?.clip ?? null : shot?.keyframe ?? null;
      output ??= shot?.output ?? null;
    }
    return { phase: "completed", output, error: null, queuePosition: 0 };
  }
  return {
    phase: "failed",
    output: null,
    error:
      job.status === "stopped"
        ? "Render stopped."
        : job.lastError ?? "Render failed.",
    queuePosition: -1,
  };
}

function asComfyRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const ref = value as Partial<ComfyRef>;
  return typeof ref.filename === "string" &&
    typeof ref.subfolder === "string" &&
    typeof ref.type === "string"
    ? { filename: ref.filename, subfolder: ref.subfolder, type: ref.type }
    : null;
}

/*
 * LAST, on purpose. Registration may start the worker loop at once (a hot
 * reload superseding a previous copy), and the loop reads every `const` above
 * through `GPU_WORKER_ITERATION_DEPENDENCIES`. See the note where this used to
 * be. `tests/gpu-worker-register-last.test.mjs` pins the order.
 */
gpuWorkerHost.register();
