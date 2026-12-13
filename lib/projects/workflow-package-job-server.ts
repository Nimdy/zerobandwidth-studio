import "server-only";
import { createWorkflowPrismFaceSession } from "@/lib/projects/workflow-prism-face-server";
import type { EarlyFaceSession } from "@/lib/lab/prism-face-session";

import {
  cancelPrompt,
  ComfyError,
  getRawHistory,
  isComfyPromptSubmissionAmbiguousError,
  isComfyExecutionInterrupted,
  queueTemplatePrompt,
  type PromptStopObservation,
} from "@/lib/comfy/client";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { createWorkflowExecutionMemorySession, type WorkflowExecutionMemorySession } from "@/lib/projects/workflow-execution-memory-server";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import {
  assertWorkflowModelDependenciesCurrent,
  assertWorkflowModelDependencyVerificationMatchesManifest,
  parseWorkflowModelDependencyVerification,
  type WorkflowModelDependencyVerification,
} from "@/lib/comfy/workflow-model-dependencies";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import { verifyAcceptedWorkflowPackageHistoryParity } from "@/lib/comfy/workflow-package-history-parity";
import { resolveSingleWorkflowPackageOutput } from "@/lib/comfy/workflow-package-output";
import {
  compileWorkflowPackage,
  type WorkflowPackageCompilation,
} from "@/lib/comfy/workflow-package-server";
import {
  assertWorkflowPackagePreparedCompilation,
  readWorkflowPackageRuntimeCheckpoint,
  recordWorkflowPackageExecutedGraphFailure,
  recordWorkflowPackageExecutedGraphPresent,
  recordWorkflowPackageOutputArtifactFailure,
  recordWorkflowPackageOutputArtifactPresent,
  recordWorkflowPackageSubmittedGraphAccepted,
  WorkflowPackageRuntimeError,
} from "@/lib/receipts/workflow-package-runtime";
import { readGenerationReceipt } from "@/lib/receipts/read";
import {
  finalizeLibraryRenderAttempt,
  recordExecutedRenderWorkflow,
  recordLibraryRenderAttempt,
} from "@/lib/qa/intelligence";
import type { JsonValue } from "@/lib/receipts/types";
import { inspectComfyQueueSafety } from "@/lib/projects/comfy-queue-safety";
import {
  activateWorkflowPackageJob,
  beginWorkflowPackageSubmissionStrict,
  currentWorkerGeneration,
  failWorkflowPackageJobAdmission,
  getJob,
  heartbeatJob,
  listActiveWorkflowPackageJobs,
  mergeJobResultStrict,
  ownsActiveJobLease,
  stopWorkflowPackageJobAdmission,
  updateJobStrict,
  type JobRecord,
  type StrictJobWriteFence,
} from "@/lib/projects/gpu-job-store";
import {
  reserveHeavyGpuForWorker,
  type HeavyGpuLease,
} from "@/lib/projects/gpu-busy";
import {
  DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS,
  type WorkflowPackageIndexedRunIdentity,
  type WorkflowPackageResourceAdapter,
  type WorkflowPackageResourceFailureResult,
  type WorkflowPackageResourceAdapterRegistry,
} from "@/lib/projects/workflow-package-resource-adapter";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import {
  comfyMemoryPolicyEvidence,
  comfyMemoryPolicyRefusalEvidence,
  freeAfterWorkflowPackageRender,
  prepareEngine,
  prepareHeavyLibraryEngine,
  shouldSkipResidentUnload,
} from "@/lib/projects/model-residency";
import { observePromptForTerminalSettlement } from "@/lib/projects/prompt-terminal-observation";
import {
  ACCEPTED_PROMPT_ABSENCE_MIN_SPAN_MS,
  ACCEPTED_PROMPT_ABSENCE_TOLERANCE,
  acceptedPromptLostReason,
  parseAcceptedPromptAbsence,
  stepAcceptedPromptAbsence,
} from "@/lib/projects/accepted-prompt-absence";
import type { ComfyRef } from "@/lib/projects/types";
import {
  WORKFLOW_PACKAGE_EXECUTION_LOST_KIND,
  WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND,
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest,
  assertWorkflowPackageJobResourceIdentity,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  readWorkflowPackageRunInputs,
  reconcileWorkflowPackageRunInputs,
  recordWorkflowPackageRunInputTerminalHistory,
  verifyWorkflowPackageRunInput,
  type WorkflowPackageRunInputRecord,
} from "@/lib/projects/workflow-package-run-inputs";

const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_HEARTBEAT_MS = 5_000;
const DEFAULT_CLEANUP_LEASE_MS = 120_000;
const DEFAULT_OBSERVATION_WAIT_MS = 1_000;

/**
 * How many CONSECUTIVE indeterminate observations before the producer is told.
 *
 * An indeterminate observation means the watcher could not reach ComfyUI or read
 * a malformed answer. It does NOT mean the render is in trouble, and treating
 * the two as the same thing put a red banner over work that was completing
 * normally.
 *
 * Measured 2026-08-24: every one of the six holds in the job ledger cleared and
 * every one of those jobs SUCCEEDED. Six for six, the report was wrong. Idle
 * `/queue` answers in under 1.4 ms, so the 5 s window is not tight for normal
 * operation -- what closes it is ComfyUI's Python event loop blocking while the
 * GPU is saturated, which is exactly when a render is healthiest.
 *
 * Three, at a 1 s poll interval, is roughly three seconds of not knowing before
 * anything is said. A genuine outage still surfaces -- it simply has to persist
 * rather than blink. The counter resets on any successful observation, so this
 * tolerates a blip, never a trend.
 */
const INDETERMINATE_OBSERVATION_TOLERANCE = 3;

/*
 * An ACCEPTED prompt that ComfyUI no longer holds is a different thing from
 * one it cannot answer about. "Absent" means /queue was read and the prompt is
 * in neither queue nor history; a ComfyUI restart produces exactly that for
 * every prompt it had accepted, and nothing brings such a prompt back. Until
 * 2026-09-05 this was held forever: one run sat "running" for an hour at
 * forty-four attempts, re-claimed every lease, with the whole queue behind it,
 * and the owner's stop from the dashboard was the only thing that ended it.
 * The orchestrator is supposed to drop and clear on its own.
 *
 * The count, its constants and the lost sentence are shared with the shot
 * clip lane since 2026-09-26 (`lib/projects/accepted-prompt-absence.ts`); how
 * an observation becomes a verdict is this lane's own, below, and differs from
 * that lane's (see that file's header). This lane counts once per CLAIM
 * (each claim observes once and holds), so three absent claims are three
 * separate reads of a readable ComfyUI at least a lease apart, and the minimum
 * span guards against a burst of re-claims (worker supersessions under hot
 * reload can claim seconds apart). An ACTIVE observation clears the count; an
 * indeterminate one leaves it as it is (not knowing is evidence of nothing),
 * and a terminal one does not clear it either: it settles the Run from its
 * history, or, when that history is unavailable, missing or malformed, holds
 * with the count as it stood. The confirming second read of an absent prompt
 * is 350 ms later (`observePromptForTerminalSettlement`).
 */

type WorkerOutcome = "settled" | "held" | "detached";

export interface WorkflowPackageWorkerContext {
  readonly workerName: string;
  readonly owner: string;
  readonly generation: number;
  readonly leaseMs?: number;
  readonly heartbeatMs?: number;
  readonly cleanupLeaseMs?: number;
  readonly observationWaitMs?: number;
}

interface DurableSubmissionState {
  readonly contractVersion: 1;
  readonly phase: "submitting" | "accepted" | "ambiguous";
  readonly promptId: string;
  readonly candidateGraphSha256: string;
  readonly candidateGraph: Record<string, unknown>;
  readonly modelVerification?: WorkflowModelDependencyVerification;
}

interface DurableOutputState {
  readonly contractVersion: 1;
  readonly role: string;
  readonly mediaKind: string;
  readonly cardinality: "one";
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}

interface DurableTerminalIntent {
  readonly contractVersion: 1;
  readonly status: "failed" | "stopped";
  readonly kind: string;
  readonly reason: string;
  readonly recordedAt: string;
}

interface DurableUnexpectedPrompt {
  readonly contractVersion: 1;
  readonly promptId: string;
  readonly expectedPromptId: string;
  readonly candidateGraphSha256: string;
  readonly observedAt: string;
}

type RuntimeCheckpoint = ReturnType<typeof readWorkflowPackageRuntimeCheckpoint>;

export interface WorkflowPackageJobDependencies {
  executionMemory: typeof createWorkflowExecutionMemorySession;
  earlyFaceObservation: typeof createWorkflowPrismFaceSession;
  compile: typeof compileWorkflowPackage;
  verifyModels: typeof assertWorkflowModelDependenciesCurrent;
  queue: typeof queueTemplatePrompt;
  observe: (promptId: string) => Promise<PromptStopObservation>;
  history: typeof getRawHistory;
  cancel: typeof cancelPrompt;
  identifyArtifact: typeof identifyLocalArtifact;
  prepare: typeof prepareEngine;
  prepareHeavy: (
    assertLive?: () => void,
    render?: Parameters<typeof prepareHeavyLibraryEngine>[2],
  ) => ReturnType<typeof prepareHeavyLibraryEngine>;
  free: typeof freeAfterWorkflowPackageRender;
  reserveGpu: typeof reserveHeavyGpuForWorker;
  inspectQueue: typeof inspectComfyQueueSafety;
  wait(ms: number): Promise<void>;
  now(): Date;
  readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  readReceipt: typeof readGenerationReceipt;
  assertPrepared: typeof assertWorkflowPackagePreparedCompilation;
  recordSubmitted: typeof recordWorkflowPackageSubmittedGraphAccepted;
  recordExecuted: typeof recordWorkflowPackageExecutedGraphPresent;
  recordExecutionFailure: typeof recordWorkflowPackageExecutedGraphFailure;
  recordOutput: typeof recordWorkflowPackageOutputArtifactPresent;
  recordOutputFailure: typeof recordWorkflowPackageOutputArtifactFailure;
  resourceAdapters: WorkflowPackageResourceAdapterRegistry;
  recordAttempt: typeof recordLibraryRenderAttempt;
  finalizeAttempt: typeof finalizeLibraryRenderAttempt;
  recordExecutedWorkflow: typeof recordExecutedRenderWorkflow;
  readRunInputs: typeof readWorkflowPackageRunInputs;
  verifyRunInput: typeof verifyWorkflowPackageRunInput;
  beginSubmission: typeof beginWorkflowPackageSubmissionStrict;
  recordRunInputTerminalHistory: typeof recordWorkflowPackageRunInputTerminalHistory;
  reconcileRunInputs: typeof reconcileWorkflowPackageRunInputs;
  afterSubmissionAccepted?(): void | Promise<void>;
  afterOutputReceipt?(): void | Promise<void>;
}

const WORKER_DEPENDENCIES: WorkflowPackageJobDependencies = {
  executionMemory: createWorkflowExecutionMemorySession,
  earlyFaceObservation: createWorkflowPrismFaceSession,
  compile: compileWorkflowPackage,
  verifyModels: assertWorkflowModelDependenciesCurrent,
  queue: queueTemplatePrompt,
  observe: observePromptForTerminalSettlement,
  history: getRawHistory,
  cancel: cancelPrompt,
  identifyArtifact: identifyLocalArtifact,
  prepare: prepareEngine,
  prepareHeavy: (assertLive = () => undefined, render) =>
    prepareHeavyLibraryEngine({}, assertLive, render),
  free: freeAfterWorkflowPackageRender,
  reserveGpu: reserveHeavyGpuForWorker,
  inspectQueue: inspectComfyQueueSafety,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => new Date(),
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
  readReceipt: readGenerationReceipt,
  assertPrepared: assertWorkflowPackagePreparedCompilation,
  recordSubmitted: recordWorkflowPackageSubmittedGraphAccepted,
  recordExecuted: recordWorkflowPackageExecutedGraphPresent,
  recordExecutionFailure: recordWorkflowPackageExecutedGraphFailure,
  recordOutput: recordWorkflowPackageOutputArtifactPresent,
  recordOutputFailure: recordWorkflowPackageOutputArtifactFailure,
  resourceAdapters: DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS,
  recordAttempt: recordLibraryRenderAttempt,
  finalizeAttempt: finalizeLibraryRenderAttempt,
  recordExecutedWorkflow: recordExecutedRenderWorkflow,
  readRunInputs: readWorkflowPackageRunInputs,
  verifyRunInput: verifyWorkflowPackageRunInput,
  beginSubmission: beginWorkflowPackageSubmissionStrict,
  recordRunInputTerminalHistory: recordWorkflowPackageRunInputTerminalHistory,
  reconcileRunInputs: reconcileWorkflowPackageRunInputs,
};

export interface WorkflowPackageAdmissionDependencies {
  list: typeof listActiveWorkflowPackageJobs;
  get: typeof getJob;
  resourceAdapters: WorkflowPackageResourceAdapterRegistry;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
}

const ADMISSION_DEPENDENCIES: WorkflowPackageAdmissionDependencies = {
  list: listActiveWorkflowPackageJobs,
  get: getJob,
  resourceAdapters: DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
};

export interface WorkflowPackageAdmissionSummary {
  activated: number;
  failed: number;
  held: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function nowIso(dependencies: Pick<WorkflowPackageJobDependencies, "now">): string {
  return dependencies.now().toISOString();
}

function jobIdentity(job: JobRecord): WorkflowPackageIndexedRunIdentity {
  if (!job.resourceType || !job.resourceId) {
    throw new Error("Workflow Package Run has no indexed resource identity.");
  }
  return {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
    stage: job.stage,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  };
}

function hasExactIndexedRunIdentity(
  job: JobRecord | null,
  identity: WorkflowPackageIndexedRunIdentity,
): job is JobRecord {
  return Boolean(
    job
    && job.id === identity.id
    && job.kind === "workflow-package"
    && job.projectId === identity.projectId
    && job.shotId === identity.shotId
    && job.stage === identity.stage
    && job.resourceType === identity.resourceType
    && job.resourceId === identity.resourceId,
  );
}

function cleanupReleasedExactRunOwner(
  result: WorkflowPackageResourceFailureResult,
): boolean {
  return result.exactRunOwnerReleased === true;
}

function summarizeObservedAdmission(
  summary: WorkflowPackageAdmissionSummary,
  observed: JobRecord | null,
  identity: WorkflowPackageIndexedRunIdentity,
  activeMeansActivated: boolean,
): void {
  if (!hasExactIndexedRunIdentity(observed, identity)) {
    summary.held += 1;
    return;
  }
  if (observed.status === "succeeded") {
    summary.activated += 1;
    return;
  }
  if (observed.status === "failed" || observed.status === "stopped") {
    summary.failed += 1;
    return;
  }
  if (
    activeMeansActivated
    && (
      observed.status === "queued"
      || observed.status === "claimed"
      || observed.status === "running"
    )
  ) {
    summary.activated += 1;
    return;
  }
  summary.held += 1;
}

function parseResourcePayload(
  job: JobRecord,
  registry: WorkflowPackageResourceAdapterRegistry,
): {
  adapter: WorkflowPackageResourceAdapter;
  payload: WorkflowPackageJobPayload;
} {
  // The generic parser proves the dispatch key is detached plain JSON. The
  // selected adapter then proves the complete resource-specific Recipe.
  const generic = parseWorkflowPackageJobPayload(job.payload);
  const adapter = registry.resolve(generic.resource.type);
  const payload = adapter.parsePayload(job.payload);
  if (payload.resource.type !== adapter.resourceType) {
    throw new Error(
      "Workflow Package resource adapter returned another resource type.",
    );
  }
  assertWorkflowPackageJobResourceIdentity(payload, job);
  adapter.assertRunIdentity(payload, jobIdentity(job));
  return { adapter, payload };
}

/**
 * Finish the short durable admission phase before the GPU worker claims work.
 * Entity ownership and Run activation replay independently after a crash.
 */
export async function reconcileWorkflowPackageAdmissions(
  dependencyOverrides: Partial<WorkflowPackageAdmissionDependencies> = {},
): Promise<WorkflowPackageAdmissionSummary> {
  const dependencies = { ...ADMISSION_DEPENDENCIES, ...dependencyOverrides };
  const summary: WorkflowPackageAdmissionSummary = {
    activated: 0,
    failed: 0,
    held: 0,
  };

  for (const job of dependencies.list()) {
    if (job.kind !== "workflow-package" || job.status !== "admitting") continue;
    let payload: WorkflowPackageJobPayload;
    let adapter: WorkflowPackageResourceAdapter;
    let identity: ReturnType<typeof jobIdentity>;
    try {
      identity = jobIdentity(job);
      ({ adapter, payload } = parseResourcePayload(
        job,
        dependencies.resourceAdapters,
      ));
    } catch (error) {
      const reason = errorMessage(error);
      try {
        const fallback = jobIdentity(job);
        // Admission may have crashed after resource ownership but before
        // receipt activation. Adapter failure is an exact-Run CAS and cannot
        // clear another Run or erase prior output.
        const fallbackAdapter = dependencies.resourceAdapters.resolve(
          fallback.resourceType,
        );
        const cleanup = await fallbackAdapter.fail({
          payload: null,
          run: fallback,
          reason,
        });
        if (!cleanupReleasedExactRunOwner(cleanup)) {
          summary.held += 1;
          continue;
        }
        const failed = job.stopRequested
          ? dependencies.stopAdmission(fallback)
          : dependencies.failAdmission(fallback, reason);
        const observed = failed ?? dependencies.get(job.id);
        summarizeObservedAdmission(summary, observed, fallback, false);
      } catch {
        summary.held += 1;
      }
      continue;
    }

    try {
      if (job.stopRequested) {
        adapter.assertRunIdentity(payload, identity);
        const cleanup = await adapter.fail({
          payload,
          run: identity,
          reason: "Workflow Package admission stopped before activation.",
        });
        if (!cleanupReleasedExactRunOwner(cleanup)) {
          summary.held += 1;
          continue;
        }
        const stopped = dependencies.stopAdmission(identity);
        const observed = stopped ?? dependencies.get(job.id);
        summarizeObservedAdmission(summary, observed, identity, false);
        continue;
      }
      adapter.assertRunIdentity(payload, identity);
      const claim = await adapter.claim({ payload, run: identity });
      if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
        const reason =
          claim.outcome === "missing"
            ? `Workflow Package ${adapter.resourceType} no longer exists.`
            : claim.outcome === "diverged"
              ? `Workflow Package ${adapter.resourceType} source changed before admission.`
              : `Workflow Package ${adapter.resourceType} is owned by another Run.`;
        // This is safe for every normalized outcome: fail is an exact-Run CAS.
        // It clears a diverged crash-window owner and is a no-op for another
        // owner or a missing resource.
        adapter.assertRunIdentity(payload, identity);
        const cleanup = await adapter.fail({
          payload,
          run: identity,
          reason,
        });
        if (!cleanupReleasedExactRunOwner(cleanup)) {
          summary.held += 1;
          continue;
        }
        const failed = dependencies.failAdmission(identity, reason);
        const observed = failed ?? dependencies.get(job.id);
        summarizeObservedAdmission(summary, observed, identity, false);
        continue;
      }

      if (dependencies.activate(identity)) {
        summary.activated += 1;
        continue;
      }

      // Another reconciler may have activated the exact same Run between our
      // item claim and transition. That is successful replay, not a reason to
      // clear the live queued owner's entity CAS.
      const replay = dependencies.get(job.id);
      if (
        hasExactIndexedRunIdentity(replay, identity)
        && (
          replay.status === "queued"
          || replay.status === "claimed"
          || replay.status === "running"
          || replay.status === "succeeded"
        )
      ) {
        summarizeObservedAdmission(summary, replay, identity, true);
        continue;
      }
      if (
        hasExactIndexedRunIdentity(replay, identity)
        && replay.status === "admitting"
        && replay.stopRequested
      ) {
        adapter.assertRunIdentity(payload, identity);
        const cleanup = await adapter.fail({
          payload,
          run: identity,
          reason: "Workflow Package admission stopped before activation.",
        });
        if (!cleanupReleasedExactRunOwner(cleanup)) {
          summary.held += 1;
          continue;
        }
        const stopped = dependencies.stopAdmission(identity);
        const observed = stopped ?? dependencies.get(job.id);
        summarizeObservedAdmission(summary, observed, identity, false);
        continue;
      }

      // Activation can fail when receipt initialization was incomplete or a
      // concurrent stop won. Clear only this exact owner; never erase output.
      adapter.assertRunIdentity(payload, identity);
      const cleanup = await adapter.fail({
        payload,
        run: identity,
        reason: "Workflow Package admission could not activate its initialized receipt.",
      });
      if (!cleanupReleasedExactRunOwner(cleanup)) {
        summary.held += 1;
        continue;
      }
      const failed = dependencies.failAdmission(
        identity,
        "Workflow Package admission could not activate its initialized receipt.",
      );
      const observed = failed ?? dependencies.get(job.id);
      summarizeObservedAdmission(summary, observed, identity, false);
    } catch {
      // A transient resource-store failure is not positive evidence that the
      // resource is missing or divergent. Leave admission durable for replay.
      summary.held += 1;
    }
  }
  return summary;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function comfyRef(value: unknown): ComfyRef | null {
  const candidate = object(value);
  if (
    typeof candidate?.filename !== "string"
    || typeof candidate.subfolder !== "string"
    || typeof candidate.type !== "string"
  ) return null;
  return {
    filename: candidate.filename,
    subfolder: candidate.subfolder,
    type: candidate.type,
  };
}

function durableSubmission(job: JobRecord): DurableSubmissionState | null {
  const value = object(job.result.workflowPackageSubmission);
  const graph = object(value?.candidateGraph);
  if (!value || !graph) return null;
  const hasModelVerification = Object.hasOwn(value, "modelVerification");
  const modelVerification = hasModelVerification
    ? parseWorkflowModelDependencyVerification(value.modelVerification)
    : null;
  const expectedKeys = [
    "contractVersion",
    "phase",
    "promptId",
    "candidateGraphSha256",
    "candidateGraph",
    ...(hasModelVerification ? ["modelVerification"] : []),
  ].sort();
  const actualKeys = Object.keys(value).sort();
  if (
    value.contractVersion !== 1
    || (value.phase !== "submitting" && value.phase !== "accepted" && value.phase !== "ambiguous")
    || typeof value.promptId !== "string"
    || !/^[a-f0-9]{64}$/.test(String(value.candidateGraphSha256))
    || actualKeys.length !== expectedKeys.length
    || actualKeys.some((key, index) => key !== expectedKeys[index])
    || (hasModelVerification && !modelVerification)
  ) return null;
  return {
    contractVersion: 1,
    phase: value.phase,
    promptId: value.promptId,
    candidateGraphSha256: String(value.candidateGraphSha256),
    candidateGraph: graph,
    ...(modelVerification ? { modelVerification } : {}),
  };
}

function durableVerificationMatchesManifest(
  state: DurableSubmissionState,
  manifest: WorkflowModelDependencyManifest | null,
): boolean {
  if (!manifest) return state.modelVerification === undefined;
  if (!state.modelVerification) return false;
  try {
    assertWorkflowModelDependencyVerificationMatchesManifest(
      state.modelVerification,
      manifest,
    );
    return true;
  } catch {
    return false;
  }
}

function durableTerminalIntent(job: JobRecord): DurableTerminalIntent | null {
  const value = object(job.result.workflowPackageTerminalIntent);
  if (
    value?.contractVersion !== 1
    || (value.status !== "failed" && value.status !== "stopped")
    || typeof value.kind !== "string"
    || !value.kind.trim()
    || typeof value.reason !== "string"
    || !value.reason.trim()
    || typeof value.recordedAt !== "string"
    || !value.recordedAt.trim()
  ) return null;
  return {
    contractVersion: 1,
    status: value.status,
    kind: value.kind,
    reason: value.reason,
    recordedAt: value.recordedAt,
  };
}

function durableUnexpectedPrompt(job: JobRecord): DurableUnexpectedPrompt | null {
  const value = object(job.result.workflowPackageUnexpectedPrompt);
  if (
    value?.contractVersion !== 1
    || typeof value.promptId !== "string"
    || !value.promptId.trim()
    || typeof value.expectedPromptId !== "string"
    || !value.expectedPromptId.trim()
    || value.promptId === value.expectedPromptId
    || typeof value.candidateGraphSha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(value.candidateGraphSha256)
    || typeof value.observedAt !== "string"
    || !value.observedAt.trim()
  ) return null;
  return {
    contractVersion: 1,
    promptId: value.promptId,
    expectedPromptId: value.expectedPromptId,
    candidateGraphSha256: value.candidateGraphSha256,
    observedAt: value.observedAt,
  };
}

function workflowOutputFromCheckpoint(
  checkpoint: RuntimeCheckpoint,
  payload: WorkflowPackageJobPayload,
): DurableOutputState | null {
  const outputs = Array.isArray(checkpoint.outputs) ? checkpoint.outputs : [];
  const match = outputs.find((candidate) => {
    const value = object(candidate);
    return value?.state === "present" && value.role === payload.output.role;
  });
  const value = object(match);
  if (!value) return null;
  const artifact = object(value.artifact) ?? object(value.identity) ?? value;
  const ref = comfyRef(artifact.locator ?? value.locator);
  const sha256 = artifact.sha256 ?? value.sha256;
  const byteLength = artifact.byteLength ?? value.byteLength;
  if (
    !ref
    || typeof sha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(sha256)
    || typeof byteLength !== "number"
    || !Number.isSafeInteger(byteLength)
    || byteLength < 0
  ) {
    throw new Error("Workflow Package output receipt has malformed artifact evidence.");
  }
  return {
    contractVersion: 1,
    role: payload.output.role,
    mediaKind: payload.output.mediaKind,
    cardinality: "one",
    ref,
    sha256,
    byteLength,
  };
}

function exactRunInputBinding(
  candidate: RuntimeCheckpoint["inputs"][number],
  record: WorkflowPackageRunInputRecord,
): boolean {
  const identity = candidate.identity;
  const locator = comfyRef(identity?.locator);
  return candidate.direction === "input"
    && candidate.contractVersion === 2
    && candidate.state === "present"
    && candidate.role === record.role
    && candidate.ordinal === record.ordinal
    && candidate.bindingId === `input:${record.role}:${record.ordinal}`
    && candidate.mediaKind === record.mediaKind
    && identity?.mediaKind === record.mediaKind
    && identity?.artifactId === `sha256:${record.sha256}`
    && identity?.sha256 === record.sha256
    && identity?.byteLength === record.byteLength
    && locator?.type === "input"
    && locator.filename === record.filename
    && locator.subfolder === record.subfolder
    && candidate.latestEvent.eventId === record.receiptEventId;
}

/**
 * Cross-check the compiled receipt projection against the immutable Run lease,
 * then hash the exact reserved file. This proves the bytes bound and retained
 * by this Run at each check; it deliberately does not claim visibility into
 * the later moment when the external ComfyUI process opens the path.
 */
async function assertCheckpointRunInputs(
  checkpoint: RuntimeCheckpoint,
  dependencies: Pick<
    WorkflowPackageJobDependencies,
    "readRunInputs" | "verifyRunInput"
  >,
  phase: "engine preparation" | "submission",
  expectedState: "ready" | "retained" | "retained-or-quarantined",
  assertLive: () => void,
): Promise<void> {
  const inputs = Array.isArray(checkpoint.inputs) ? checkpoint.inputs : [];
  const records = dependencies.readRunInputs(checkpoint.runId);
  if (inputs.length !== records.length) {
    throw new Error(
      `Workflow Package Run-input lease count differs from its receipt before ${phase}.`,
    );
  }
  const byBinding = new Map(
    inputs.map((candidate) => [candidate.bindingId, candidate] as const),
  );
  if (byBinding.size !== inputs.length) {
    throw new Error(`Workflow Package input bindings are duplicated before ${phase}.`);
  }
  const retainedOriginQuarantine = (
    candidate: RuntimeCheckpoint["inputs"][number],
    record: WorkflowPackageRunInputRecord | undefined,
  ): boolean => Boolean(
    expectedState === "retained-or-quarantined"
    && record
    && record.state === "quarantined"
    && record.retainedAt !== null
    && exactRunInputBinding(candidate, record),
  );
  const requiredLiveState = expectedState === "retained-or-quarantined"
    ? "retained"
    : expectedState;
  for (const record of records) {
    const bindingId = `input:${record.role}:${record.ordinal}`;
    const candidate = byBinding.get(bindingId);
    if (!candidate || !exactRunInputBinding(candidate, record)) {
      throw new Error(
        `Workflow Package input role ${record.role} differs from its immutable Run lease before ${phase}.`,
      );
    }
    if (retainedOriginQuarantine(candidate, record)) {
      // Quarantine is monotonic. After POST, keep the exact receipt binding so
      // terminal evidence can settle the lane, but never re-open or re-verify
      // the path as trusted conditioning input.
      assertLive();
      continue;
    }
    if (record.state !== requiredLiveState) {
      throw new Error(
        `Workflow Package input role ${record.role} must be ${expectedState} before ${phase}; observed ${record.state}.`,
      );
    }
    assertLive();
    try {
      const current = await dependencies.verifyRunInput(record);
      if (
        !retainedOriginQuarantine(candidate, current)
        && (!exactRunInputBinding(candidate, current) || current.state !== requiredLiveState)
      ) {
        throw new Error("Run-input identity changed during verification.");
      }
    } catch (error) {
      const current = dependencies.readRunInputs(checkpoint.runId).find(
        (candidateRecord) =>
          candidateRecord.role === record.role
          && candidateRecord.ordinal === record.ordinal,
      );
      if (retainedOriginQuarantine(candidate, current)) {
        assertLive();
        continue;
      }
      throw new Error(
        `Workflow Package immutable input bytes are unavailable before ${phase} for role ${record.role}: ${errorMessage(error)}`,
        { cause: error },
      );
    }
    assertLive();
  }
}

function checkpointOutputFailure(
  checkpoint: RuntimeCheckpoint,
  payload: WorkflowPackageJobPayload,
): { reason: string; status: "failed" | "stopped" } | null {
  const outputs = Array.isArray(checkpoint.outputs) ? checkpoint.outputs : [];
  const match = outputs.find((candidate) => {
    const value = object(candidate);
    return value?.state === "failed" && value.role === payload.output.role;
  });
  const value = object(match);
  if (!value) return null;
  const event = object(value.latestEvent);
  const payloadValue = object(event?.payload);
  const evidence = object(payloadValue?.evidence);
  return {
    reason: typeof payloadValue?.reason === "string"
      ? payloadValue.reason
      : "Declared Workflow Package output failed.",
    // A process can disappear after the receipt append but before terminal intent.
    // Replay the decision bound there, rather than reinterpreting a later Stop.
    status: evidence?.status === "execution-interrupted" && evidence.stopRequested === true
      ? "stopped" : "failed",
  };
}

function declarationFor(
  compilation: WorkflowPackageCompilation,
  payload: WorkflowPackageJobPayload,
) {
  const matches = compilation.declaredArtifacts.filter(
    (candidate) => candidate.id === payload.output.role && candidate.direction === "output",
  );
  if (matches.length !== 1) {
    throw new Error(
      `Workflow Package must declare exactly one output role ${payload.output.role}.`,
    );
  }
  const declaration = matches[0];
  if (
    declaration.mediaKind !== payload.output.mediaKind
    || declaration.cardinality !== payload.output.cardinality
  ) {
    throw new Error("Workflow Package output contract differs from its pinned declaration.");
  }
  return declaration;
}

function bindingValue(payload: WorkflowPackageJobPayload, slotId: string): unknown {
  return payload.bindings.find((binding) => binding.slotId === slotId)?.value;
}

function executionError(history: unknown, promptId: string): { reason: string; interrupted: boolean } | null {
  const entry = object(object(history)?.[promptId]);
  const status = object(entry?.status);
  if (status?.status_str !== "error") return null;
  const messages = status.messages;
  if (isComfyExecutionInterrupted(messages)) {
    return { reason: "ComfyUI execution was interrupted.", interrupted: true };
  }
  if (Array.isArray(messages)) {
    for (const candidate of messages) {
      if (!Array.isArray(candidate) || candidate[0] !== "execution_error") continue;
      const detail = object(candidate[1]);
      if (typeof detail?.exception_message === "string") return { reason: detail.exception_message, interrupted: false };
    }
  }
  return { reason: "ComfyUI reported a terminal Workflow Package execution error.", interrupted: false };
}

class DetachedWorkerError extends Error {
  constructor() {
    super("Workflow Package worker ownership changed.");
    this.name = "DetachedWorkerError";
  }
}

/**
 * Execute or recover one claimed generic package Run. The deterministic Run
 * UUID is also the only Comfy prompt id; any crossed submission boundary is
 * observed, never replayed.
 */
export async function runWorkflowPackageJob(
  initialJob: JobRecord,
  context: WorkflowPackageWorkerContext,
  dependencyOverrides: Partial<WorkflowPackageJobDependencies> = {},
): Promise<WorkerOutcome> {
  const dependencies = { ...WORKER_DEPENDENCIES, ...dependencyOverrides };
  const leaseMs = context.leaseMs ?? DEFAULT_LEASE_MS;
  const heartbeatMs = context.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const cleanupLeaseMs = context.cleanupLeaseMs ?? DEFAULT_CLEANUP_LEASE_MS;
  const observationWaitMs = context.observationWaitMs ?? DEFAULT_OBSERVATION_WAIT_MS;
  const indexedRun = jobIdentity(initialJob);
  const fence: StrictJobWriteFence = {
    workerName: context.workerName,
    owner: context.owner,
    generation: context.generation,
  };
  let gpuLease: HeavyGpuLease | null = null;
  let submissionBoundary = false;
  let terminalized = false;
  let jobLeaseWindowMs = leaseMs;
  let resourceAdapter: WorkflowPackageResourceAdapter | null = null;
  let terminalRunInputIntegrityFailure: string | null = null;
  let executionMemory: WorkflowExecutionMemorySession | null = null;
  let earlyFaceObservation: EarlyFaceSession | null = null;

  const alive = (): boolean =>
    currentWorkerGeneration(context.workerName) === context.generation
    && ownsActiveJobLease(initialJob.id, fence);
  const requireAlive = (): void => {
    if (!alive()) throw new DetachedWorkerError();
    if (gpuLease && !gpuLease.renew(Date.now())) throw new DetachedWorkerError();
  };
  const latest = (): JobRecord => {
    const job = getJob(initialJob.id);
    if (!job) throw new DetachedWorkerError();
    return job;
  };
  const merge = (patch: Record<string, unknown>): JobRecord => {
    requireAlive();
    const updated = mergeJobResultStrict(initialJob.id, patch, fence);
    if (!updated) throw new DetachedWorkerError();
    return updated;
  };
  const persistSubmission = (
    state: DurableSubmissionState,
    resultPatch: Record<string, unknown> = {},
  ): JobRecord => {
    requireAlive();
    const current = latest();
    const updated = state.phase === "submitting"
      ? dependencies.beginSubmission(
          initialJob.id,
          state as unknown as Readonly<Record<string, unknown>>,
          resultPatch,
          fence,
        )
      : updateJobStrict(
          initialJob.id,
          {
            promptId: initialJob.id,
            result: {
              ...current.result,
              ...resultPatch,
              workflowPackageSubmission: state,
            },
          },
          fence,
        );
    if (!updated) throw new DetachedWorkerError();
    return updated;
  };
  const hold = (reason: string): WorkerOutcome => {
    if (alive()) {
      mergeJobResultStrict(
        initialJob.id,
        {
          workflowPackageHold: {
            reason,
            observedAt: nowIso(dependencies),
          },
        },
        fence,
      );
    }
    return "held";
  };
  const reconcileInputsAfterTerminal = async (): Promise<void> => {
    try {
      await dependencies.reconcileRunInputs({ runId: initialJob.id });
    } catch {
      // The Run is already terminal. The durable GPU mutation loop replays this
      // database-led cleanup; no request/GET path is allowed to mutate it.
    }
  };
  const currentRunInputIntegrityFailure = (): string | null => {
    // Checkpoint recovery admits quarantine only with retained provenance. Keep
    // this terminal gate fail-closed for any quarantine in case state changes
    // after that check or storage invariants are violated.
    const quarantined = dependencies.readRunInputs(initialJob.id).filter(
      (input) => input.state === "quarantined",
    );
    if (quarantined.length === 0) return null;
    const roles = quarantined
      .map((input) => `${input.role}:${input.ordinal}`)
      .sort()
      .join(", ");
    return `Workflow Package Run input ${roles} is quarantined; conditioning integrity cannot be proven and no output may be adopted.`;
  };
  const refreshRunInputIntegrityFailure = (): string | null => {
    terminalRunInputIntegrityFailure = currentRunInputIntegrityFailure()
      ?? terminalRunInputIntegrityFailure;
    return terminalRunInputIntegrityFailure;
  };
  const attachRunInputTerminalEvidence = (receiptEventId: string): void => {
    for (const input of dependencies.readRunInputs(initialJob.id)) {
      requireAlive();
      dependencies.recordRunInputTerminalHistory({
        runId: input.runId,
        role: input.role,
        ordinal: input.ordinal,
        receiptEventId,
        recordedAt: nowIso(dependencies),
      });
    }
    refreshRunInputIntegrityFailure();
  };
  const recoverRunInputTerminalEvidence = (checkpoint: RuntimeCheckpoint): void => {
    if (checkpoint.executed.state === "pending") return;
    if (dependencies.readRunInputs(initialJob.id).length === 0) return;
    const receipt = dependencies.readReceipt(initialJob.id);
    if (receipt.status !== "available") {
      throw new Error("Workflow Package terminal receipt evidence is unavailable for Run-input recovery.");
    }
    const matches = receipt.history.filter(
      (event) => event.eventKey === "executed-graph:terminal"
        && event.link === "executed-graph"
        && event.state === checkpoint.executed.state,
    );
    if (matches.length !== 1) {
      throw new Error("Workflow Package terminal receipt evidence is ambiguous for Run-input recovery.");
    }
    attachRunInputTerminalEvidence(matches[0].eventId);
  };

  if (initialJob.kind !== "workflow-package") {
    throw new Error("Workflow Package worker received another job kind.");
  }
  const running = updateJobStrict(
    initialJob.id,
    {
      status: "running",
      startedAt: initialJob.startedAt ?? nowIso(dependencies),
      leaseOwner: context.owner,
      workerGeneration: context.generation,
    },
    fence,
  );
  if (!running) return "detached";
  // Establish uncertainty before any fallible payload/catalog/entity work.
  // A stale process may have crossed POST even when the result mirror is
  // malformed; only terminal observation may permit cleanup from here.
  submissionBoundary =
    running.result.workflowPackageSubmission !== undefined
    || running.promptId === running.id;

  const heartbeat = setInterval(() => {
    heartbeatJob(
      initialJob.id,
      context.workerName,
      context.owner,
      context.generation,
      jobLeaseWindowMs,
    );
    if (currentWorkerGeneration(context.workerName) !== context.generation) return;
    gpuLease?.renew(Date.now());
  }, heartbeatMs);
  heartbeat.unref?.();

  let payload: WorkflowPackageJobPayload | null = null;
  const terminalFailure = async (
    reason: string,
    status: "failed" | "stopped" = "failed",
    kind = "runtime-failure",
  ): Promise<WorkerOutcome> => {
    requireAlive();
    const current = latest();
    const existingIntent = durableTerminalIntent(current);
    if (
      current.result.workflowPackageTerminalIntent !== undefined
      && !existingIntent
    ) {
      return hold("Durable Workflow Package terminal intent is malformed.");
    }
    const integrityFailure = terminalRunInputIntegrityFailure;
    const intent: DurableTerminalIntent = existingIntent ?? {
      contractVersion: 1,
      status,
      kind: integrityFailure ? "run-input-integrity" : kind,
      reason: integrityFailure ?? reason,
      recordedAt: nowIso(dependencies),
    };
    merge({
      workflowPackageTerminalIntent: intent,
      workflowPackageHold: null,
    });
    jobLeaseWindowMs = cleanupLeaseMs;
    heartbeatJob(
      initialJob.id,
      context.workerName,
      context.owner,
      context.generation,
      cleanupLeaseMs,
    );
    requireAlive();
    const failureAdapter = resourceAdapter
      ?? dependencies.resourceAdapters.resolve(indexedRun.resourceType);
    if (payload) failureAdapter.assertRunIdentity(payload, indexedRun);
    const cleanup = await failureAdapter.fail({
      payload,
      run: indexedRun,
      reason: intent.reason,
      assertLive: requireAlive,
    });
    requireAlive();
    if (!cleanupReleasedExactRunOwner(cleanup)) {
      return hold(
        `Workflow Package terminal cleanup retained the exact Run owner (${cleanup.outcome}); terminalization is held for replay.`,
      );
    }
    await earlyFaceObservation?.seal("The Run settled before unfinished early CPU observations completed.");
    await executionMemory?.seal();
    requireAlive();
    if (gpuLease) await dependencies.free(payload!.engine, requireAlive);
    requireAlive();
    const terminal = updateJobStrict(
      initialJob.id,
      {
        status: intent.status,
        lastError: intent.reason,
        finishedAt: nowIso(dependencies),
        result: {
          ...latest().result,
          workflowPackageTerminalIntent: intent,
          workflowPackageHold: null,
        },
      },
      fence,
    );
    if (!terminal) throw new DetachedWorkerError();
    terminalized = true;
    await reconcileInputsAfterTerminal();
    dependencies.finalizeAttempt(initialJob.id, "failed", { error: intent.reason });
    return "settled";
  };

  const settleOutput = async (output: DurableOutputState): Promise<WorkerOutcome> => {
    requireAlive();
    if (refreshRunInputIntegrityFailure()) {
      return terminalFailure(terminalRunInputIntegrityFailure!);
    }
    jobLeaseWindowMs = cleanupLeaseMs;
    heartbeatJob(
      initialJob.id,
      context.workerName,
      context.owner,
      context.generation,
      cleanupLeaseMs,
    );
    requireAlive();
    let currentArtifact: { sha256: string; byteLength: number };
    try {
      currentArtifact = await dependencies.identifyArtifact(output.ref);
    } catch (error) {
      return hold(
        `Receipt-bound Workflow Package output bytes are unavailable: ${errorMessage(error)}`,
      );
    }
    requireAlive();
    if (refreshRunInputIntegrityFailure()) {
      return terminalFailure(terminalRunInputIntegrityFailure!);
    }
    if (
      currentArtifact.sha256 !== output.sha256
      || currentArtifact.byteLength !== output.byteLength
    ) {
      return hold(
        `Receipt-bound Workflow Package output bytes changed before ${resourceAdapter!.resourceType} adoption.`,
      );
    }
    merge({ workflowPackageOutput: output, workflowPackageHold: null });
    requireAlive();
    if (refreshRunInputIntegrityFailure()) {
      return terminalFailure(terminalRunInputIntegrityFailure!);
    }
    resourceAdapter!.assertRunIdentity(payload!, indexedRun);
    const adoption = await resourceAdapter!.adopt({
      payload: payload!,
      run: indexedRun,
      output: output.ref,
      assertLive: requireAlive,
    });
    requireAlive();
    if (adoption.outcome !== "adopted" && adoption.outcome !== "already-adopted") {
      return await terminalFailure(
        `Verified Workflow Package output could not be adopted (${adoption.outcome}); receipt evidence remains available.`,
      );
    }
    await earlyFaceObservation?.seal("The Run settled before unfinished early CPU observations completed.");
    await executionMemory?.seal();
    requireAlive();
    if (gpuLease) await dependencies.free(payload!.engine, requireAlive);
    requireAlive();
    const terminal = updateJobStrict(
      initialJob.id,
      {
        status: "succeeded",
        lastError: null,
        finishedAt: nowIso(dependencies),
        result: {
          ...latest().result,
          workflowPackageOutput: output,
          workflowPackageHold: null,
          phase: "completed",
        },
      },
      fence,
    );
    if (!terminal) throw new DetachedWorkerError();
    terminalized = true;
    await reconcileInputsAfterTerminal();
    dependencies.finalizeAttempt(initialJob.id, "succeeded", {
      artifact: { image: output.ref, sha256: output.sha256, byteLength: output.byteLength },
    });
    return "settled";
  };

  const acquireGpuLease = async (
    allowedPromptIds: readonly string[],
  ): Promise<WorkerOutcome | null> => {
    if (gpuLease) return null;
    for (;;) {
      requireAlive();
      const waiting = latest();
      if (waiting.stopRequested && !submissionBoundary) {
        return terminalFailure(
          "Workflow Package render stopped before submission.",
          "stopped",
          "stop-requested",
        );
      }
      const reservation = dependencies.reserveGpu(
        initialJob.id,
        `Workflow Package · ${payload!.resource.id}`,
        Date.now(),
        `worker:${initialJob.id}:${context.generation}:${context.owner}`,
        fence,
      );
      if (reservation.admitted) {
        gpuLease = reservation.lease;
        const queueSafety = await dependencies.inspectQueue([...allowedPromptIds]);
        requireAlive();
        if (queueSafety.safe) return null;
        gpuLease.release();
        gpuLease = null;
      }
      await dependencies.wait(2_000);
    }
  };

  try {
    try {
      const parsed = parseResourcePayload(running, dependencies.resourceAdapters);
      payload = parsed.payload;
      resourceAdapter = parsed.adapter;
    } catch (error) {
      return submissionBoundary
        ? hold(`Crossed Workflow Package payload cannot be reconstructed: ${errorMessage(error)}`)
        : await terminalFailure(errorMessage(error));
    }

    // Restore before terminal-intent replay: old Runs without this checkpoint stay absent.
    // Every checkpoint write uses the same strict lease fence as the render owner.
    executionMemory = dependencies.executionMemory({
      runId: initialJob.id,
      evidenceEpoch: payload.evidenceEpoch,
      checkpoint: latest().result.executionMemoryCheckpoint,
      assertLive: requireAlive,
      persist: (memoryCheckpoint) => { merge({ executionMemoryCheckpoint: memoryCheckpoint }); },
      now: () => dependencies.now().getTime(),
    });

    earlyFaceObservation = dependencies.earlyFaceObservation({
      runId: initialJob.id, evidenceEpoch: payload.evidenceEpoch, resource: payload.resource,
      generation: context.generation, assertLive: requireAlive, readResult: () => latest().result,
      merge: (patch) => merge(patch),
      stopControl:{
        read:()=>{const job=latest();return {stopRequested:job.stopRequested,terminal:job.result.workflowPackageTerminalIntent!==undefined||job.result.workflowPackageOutput!==undefined||!['claimed','running'].includes(job.status)};},
        request:(checkpoint)=>{
          // Called synchronously inside the receipt owner's transaction: the manual
          // flag, terminal cursor and result/flag write share its SQLite snapshot.
          requireAlive();const job=latest();
          if(stableJsonSha256(job.result.earlyFaceStop)!==stableJsonSha256(checkpoint))throw new Error("Early face Stop cursor changed before request.");
          const terminal=job.result.workflowPackageTerminalIntent!==undefined||job.result.workflowPackageOutput!==undefined;
          const state=terminal?"terminal-before-request":job.stopRequested?"already-requested":"set-by-policy";
          const result={...job.result,earlyFaceStop:{...checkpoint,request:{state,at:nowIso(dependencies),workerGeneration:context.generation}}};
          const updated=updateJobStrict(initialJob.id,{result,...(terminal?{}:{stopRequested:true})},fence);
          if(!updated)throw new DetachedWorkerError();
        },
      },
    });

    const pendingTerminal = durableTerminalIntent(latest());
    if (latest().result.workflowPackageTerminalIntent !== undefined) {
      if (!pendingTerminal) return hold("Durable Workflow Package terminal intent is malformed.");
      const acquisitionOutcome = await acquireGpuLease([initialJob.id]);
      if (acquisitionOutcome) return acquisitionOutcome;
      return await terminalFailure(
        pendingTerminal.reason,
        pendingTerminal.status,
        pendingTerminal.kind,
      );
    }

    let checkpoint: RuntimeCheckpoint;
    try {
      checkpoint = dependencies.readCheckpoint({
        runId: initialJob.id,
        evidenceEpoch: payload.evidenceEpoch,
      });
      if (checkpoint.submitted.state === "present") submissionBoundary = true;
    } catch (error) {
      return hold(`Workflow Package receipt checkpoint is unavailable: ${errorMessage(error)}`);
    }

    if (!submissionBoundary) {
      resourceAdapter.assertRunIdentity(payload, indexedRun);
      const ownership = await resourceAdapter.claim({
        payload,
        run: indexedRun,
      });
      requireAlive();
      if (ownership.outcome !== "claimed" && ownership.outcome !== "already-owned") {
        return await terminalFailure(
          `Workflow Package ${resourceAdapter.resourceType} ownership is no longer valid (${ownership.outcome}).`,
        );
      }
    }

    let compilation: WorkflowPackageCompilation;
    let modelManifest: WorkflowModelDependencyManifest | null;
    try {
      compilation = await dependencies.compile({
        artifactId: payload.package.artifactId,
        expectedRevisionId: payload.package.expectedRevisionId,
        bindings: payload.bindings,
      });
      declarationFor(compilation, payload);
      modelManifest = assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
        payload,
        compilation,
      );
    } catch (error) {
      return submissionBoundary
        ? hold(`Crossed Workflow Package compilation cannot be reconstructed: ${errorMessage(error)}`)
        : await terminalFailure(errorMessage(error));
    }
    requireAlive();

    try {
      checkpoint = dependencies.assertPrepared({
        runId: initialJob.id,
        evidenceEpoch: payload.evidenceEpoch,
        compilation,
        resource: payload.resource,
      });
    } catch (error) {
      if (
        error instanceof WorkflowPackageRuntimeError
        && error.code === "receipt-unavailable"
      ) {
        return hold(`Workflow Package receipt checkpoint is unavailable: ${error.message}`);
      }
      const reason =
        `Workflow Package prepared receipt does not match its exact recompilation: ${errorMessage(error)}`;
      return submissionBoundary ? hold(reason) : await terminalFailure(reason);
    }
    try {
      await assertCheckpointRunInputs(
        checkpoint,
        dependencies,
        "engine preparation",
        submissionBoundary || checkpoint.submitted.state === "present"
          ? "retained-or-quarantined"
          : "ready",
        requireAlive,
      );
    } catch (error) {
      const reason = errorMessage(error);
      return submissionBoundary ? hold(reason) : await terminalFailure(reason);
    }

    const expectedGraphSha256 = compilation.receipt.submittedGraphSha256;
    let submissionModelVerification: WorkflowModelDependencyVerification | null = null;
    const publishAcceptedTelemetry = (): void => {
      if (object(latest().result.workflowPackageTelemetry)?.attemptRecorded === true) return;
      requireAlive();
      const promptValue = bindingValue(payload!, "prompt");
      const seedValue = bindingValue(payload!, "seed");
      const widthValue = bindingValue(payload!, "width");
      const heightValue = bindingValue(payload!, "height");
      try {
        const telemetry = resourceAdapter!.telemetry(payload!);
        const entityName = resourceAdapter!.sourceName(payload!);
        if (typeof telemetry.kind !== "string" || telemetry.kind.trim().length === 0) {
          throw new Error("Workflow Package telemetry kind must be non-blank.");
        }
        if (typeof entityName !== "string" || entityName.trim().length === 0) {
          throw new Error("Workflow Package resource source name must be non-blank.");
        }
        const recorded = dependencies.recordAttempt({
          kind: telemetry.kind,
          promptId: initialJob.id,
          entityId: payload!.resource.id,
          entityName,
          ...(telemetry.projectId !== undefined
            ? { projectId: telemetry.projectId }
            : {}),
          ...(telemetry.subEntityName !== undefined
            ? { subEntityName: telemetry.subEntityName }
            : {}),
          prompt: typeof promptValue === "string" ? promptValue : "",
          engine: payload!.engine,
          seed: typeof seedValue === "number" ? seedValue : null,
          width: typeof widthValue === "number" ? widthValue : null,
          height: typeof heightValue === "number" ? heightValue : null,
          templateId: payload!.package.artifactId,
          workflow: compilation.workflow,
        });
        if (recorded !== true) return;
      } catch {
        return;
      }
      merge({
        workflowPackageTelemetry: {
          attemptRecorded: true,
          acceptedAt: nowIso(dependencies),
        },
      });
    };
    const durable = durableSubmission(latest());
    if (durable) {
      submissionBoundary = true;
      if (
        durable.promptId !== initialJob.id
        || durable.candidateGraphSha256 !== expectedGraphSha256
        || stableJsonSha256(durable.candidateGraph) !== expectedGraphSha256
        || !durableVerificationMatchesManifest(durable, modelManifest)
      ) {
        return hold(
          "Durable Workflow Package submission evidence conflicts with the pinned compilation after a possible POST.",
        );
      }
    } else if (latest().result.workflowPackageSubmission !== undefined) {
      return hold("Durable Workflow Package submission state is malformed after a possible POST.");
    }

    if (checkpoint.submitted.state === "present") {
      submissionBoundary = true;
      if (
        checkpoint.submitted.promptId !== initialJob.id
        || checkpoint.submitted.graphSha256 !== expectedGraphSha256
        || (modelManifest
          ? !checkpoint.submitted.modelVerification
          : checkpoint.submitted.modelVerification !== undefined)
        || (durable
          && stableJsonSha256(durable.modelVerification ?? null)
            !== stableJsonSha256(checkpoint.submitted.modelVerification ?? null))
      ) {
        return hold("Submitted-graph receipt conflicts with the deterministic Workflow Package Run.");
      }
      if (!durable) {
        const recoveredAccepted: DurableSubmissionState = {
          contractVersion: 1,
          phase: "accepted",
          promptId: initialJob.id,
          candidateGraphSha256: expectedGraphSha256,
          candidateGraph: compilation.workflow,
          ...(checkpoint.submitted.modelVerification
            ? { modelVerification: checkpoint.submitted.modelVerification }
            : {}),
        };
        persistSubmission(recoveredAccepted);
      }
    }

    const unexpectedPrompt = durableUnexpectedPrompt(latest());
    if (
      latest().result.workflowPackageUnexpectedPrompt !== undefined
      && (
        !unexpectedPrompt
        || unexpectedPrompt.expectedPromptId !== initialJob.id
        || unexpectedPrompt.candidateGraphSha256 !== expectedGraphSha256
      )
    ) {
      return hold("Durable unexpected-prompt evidence conflicts with the pinned Workflow Package Run.");
    }

    // Reclaim the shared lane using the strict job fence. A prior process may
    // still own the slot under this same Run id; reserveHeavyGpuForWorker may
    // atomically replace only that stale generation.
    const acquisitionOutcome = await acquireGpuLease(
      submissionBoundary
        ? [initialJob.id, ...(unexpectedPrompt ? [unexpectedPrompt.promptId] : [])]
        : [],
    );
    if (acquisitionOutcome) return acquisitionOutcome;

    if (unexpectedPrompt) {
      const observedPromptIds = [initialJob.id, unexpectedPrompt.promptId];
      for (const promptId of observedPromptIds) {
        await dependencies.cancel(promptId).catch(() => undefined);
      }
      for (;;) {
        let active = false;
        for (const promptId of observedPromptIds) {
          const observation = await dependencies.observe(promptId);
          requireAlive();
          if (observation.state === "indeterminate") {
            return hold(
              `Unexpected ComfyUI prompt ${unexpectedPrompt.promptId} cannot be reconciled: ${observation.error}`,
            );
          }
          if (observation.state === "active") active = true;
        }
        if (active) {
          await dependencies.wait(observationWaitMs);
          continue;
        }
        return terminalFailure(
          `ComfyUI returned unexpected prompt id ${unexpectedPrompt.promptId}; expected ${initialJob.id}. Both prompt ids are now terminal or absent, so no output was adopted.`,
          "failed",
          "unexpected-prompt-id",
        );
      }
    }

    if (checkpoint.submitted.state === "present") publishAcceptedTelemetry();
    recoverRunInputTerminalEvidence(checkpoint);

    const recoveredInputIntegrityFailure = refreshRunInputIntegrityFailure();
    if (checkpoint.executed.state !== "pending" && recoveredInputIntegrityFailure) {
      return await terminalFailure(recoveredInputIntegrityFailure);
    }

    const receiptOutput = workflowOutputFromCheckpoint(checkpoint, payload);
    if (receiptOutput) return await settleOutput(receiptOutput);
    const outputFailure = checkpointOutputFailure(checkpoint, payload);
    if (outputFailure) return await terminalFailure(outputFailure.reason, outputFailure.status);
    if (checkpoint.executed.state === "failed") {
      return await terminalFailure("Workflow Package receipt records a terminal execution failure.");
    }

    if (!submissionBoundary) {
      if (latest().stopRequested) {
        return await terminalFailure("Workflow Package render stopped before submission.", "stopped");
      }
      if (modelManifest) {
        try {
          requireAlive();
          const verified = await dependencies.verifyModels(modelManifest);
          requireAlive();
          assertWorkflowModelDependencyVerificationMatchesManifest(
            verified,
            modelManifest,
          );
        } catch (error) {
          return await terminalFailure(
            `Workflow Package model bytes failed verification before engine preparation: ${errorMessage(error)}`,
          );
        }
      }
      /*
       * THE ONE DOOR EVERY PACKAGE PASSES THROUGH, WHATEVER LANE ADMITTED IT.
       *
       * `workflow-hosts.json` is the single declaration of which machine runs
       * which package, but until 2026-09-23 it was enforced only by features
       * that chose to ASK: the still-engine picker, the sketch-engine picker,
       * the LTX package selection, clip effects and character looks. A lane
       * that never names an engine never asked, so the scoping did not reach
       * it. `compileWorkflowPackage` checks revision, role, status and format
       * and deliberately does not check hosts -- `trace:slots` has to compile
       * every package on whatever machine it runs on.
       *
       * That gap made the owner's instruction ("remove all qwen from dgx
       * pipelines") false in exactly the place it mattered: the conditioned
       * keyframe admission builds `qwen-image-edit-2511-project-keyframe` with
       * no engine field, so `stillEngineHardwareRefusal` saw `undefined`,
       * returned null, and the Spark submitted Qwen anyway. Scoping a package
       * off a machine has to mean it cannot RUN there, not that one picker
       * declines to offer it.
       *
       * This reads `payload.package.artifactId` -- the package actually about
       * to be submitted, not the one someone intended -- so it holds for every
       * adapter and every future lane without each having to remember. A
       * package absent from the declaration runs everywhere, unchanged.
       */
      const hostRefusal = workflowPackagesHostRefusal(
        payload.package.artifactId,
        [payload.package.artifactId],
        currentRuntimePolicy().id,
      );
      if (hostRefusal) return await terminalFailure(hostRefusal);
      const preparation = resourceAdapter.enginePreparation(payload);
      if (
        preparation.engine !== payload.engine
        || typeof preparation.skipFree !== "boolean"
        || (preparation.forceUnload !== undefined && typeof preparation.forceUnload !== "boolean")
        || (preparation.minFreeBytes !== undefined && !(Number.isSafeInteger(preparation.minFreeBytes) && preparation.minFreeBytes > 0))
      ) {
        return await terminalFailure(
          "Workflow Package resource adapter declared an invalid engine preparation policy.",
        );
      }
      /*
       * A STILL OR A CLIP RELEASES THE PLANNER BRAIN FIRST (D6, enforced
       * 2026-09-25): the guardian waits for a planning pass in flight, then
       * stops the planner before this model loads. A project keyframe is a
       * still, and so is an R&D Lab still (2026-09-26: a Lab still loads the
       * same engines at sizes up to 4 MP, beside the 35B otherwise); any LTX
       * package is a clip, and the guardian treats it as one even unnamed.
       * Sketches, proofs and library views keep the planner.
       */
      const stillRender = payload.resource.type === "project-keyframe"
        || payload.resource.type === "lab-run";
      const plannerRender =
        stillRender || preparation.engine === "ltx"
          ? {
            workload: preparation.engine === "ltx" ? "clip" as const : "still" as const,
            runId: initialJob.id,
            projectId: initialJob.projectId,
            shotId: initialJob.shotId,
            /* What a reviewed keep lane matches on (lib/projects/planner-keep.ts); the release itself does not read it. */
            packageId: payload.package.artifactId,
          }
          : undefined;
      if (
        preparation.engine === "qwen-image-edit"
        && preparation.skipFree
        && !shouldSkipResidentUnload()
      ) {
        return await terminalFailure(
          "Heavy Qwen Workflow Packages cannot skip cold VRAM preparation.",
        );
      }
      /*
       * A GUARDIAN REFUSAL IS NAMED AS ONE (2026-09-26). Whatever the residency
       * guardian throws while it prepares the engine (a BF16 load under a
       * memory mode that cannot hold it, VRAM or host RAM it could not free,
       * the planner it could not release) fails the Run before anything is
       * submitted, exactly as before; the terminal intent's kind now says it
       * was the guardian, so an unattended caller can stop on it rather than
       * read the sentence. The R&D Lab's ladders halt on this kind and never
       * re-admit (AGENTS.md: after a guardian refusal, stop). The BF16 refusal
       * also records the memory policy it rested on, as the admitted load does.
       */
      let prepared: Awaited<ReturnType<typeof dependencies.prepare>> | undefined;
      try {
        if (preparation.engine === "qwen-image-edit") {
          await dependencies.prepareHeavy(requireAlive, plannerRender);
        } else {
          prepared = await dependencies.prepare(
            preparation.engine,
            preparation.skipFree || shouldSkipResidentUnload(),
            requireAlive,
            {
              pinnedWorkflow: compilation.workflow,
              /*
               * The verified manifest of the package about to run: the guardian
               * reads it for the BF16 precondition (a BF16 LTX transformer is
               * refused by name under a memory mode that cannot hold it).
               */
              ...(modelManifest ? { modelManifest } : {}),
              /* Only a lane that declares them passes them: the clip effects unload first. */
              ...(preparation.forceUnload ? { forceUnload: true } : {}),
              ...(preparation.minFreeBytes !== undefined ? { minFreeBytes: preparation.minFreeBytes } : {}),
              ...(plannerRender ? { render: plannerRender } : {}),
              /*
               * THE OPT-IN TO A MEMORY-MODE SWITCH (DGX Spark): this worker
               * holds the heavy slot and has submitted nothing, so the
               * guardian may restart ComfyUI into d0 for a BF16 Run (or back
               * to studio for any other) before it frees or loads anything.
               */
              memoryPolicySwitch: { jobId: initialJob.id },
            },
          );
        }
      } catch (error) {
        if (error instanceof DetachedWorkerError) throw error;
        /* A refusal on memory-policy grounds records the policy it rested on, and the switch when one ran. */
        const refusalEvidence = comfyMemoryPolicyRefusalEvidence(error);
        if (refusalEvidence) merge({ comfyMemoryPolicy: refusalEvidence });
        return await terminalFailure(
          errorMessage(error),
          "failed",
          WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND,
        );
      }
      /*
       * THE MEMORY MODE THIS RUN LOADED UNDER, as runtime evidence: the
       * running ComfyUI's launch flags, read by the guardian at admission to
       * the GPU (after any switch it made), so a recipe card can say which
       * policy produced the take, and whether ComfyUI was restarted for it.
       * Absent where the guardian read none (the 5090's ordinary path).
       */
      const policyEvidence = comfyMemoryPolicyEvidence(prepared);
      if (policyEvidence) merge({ comfyMemoryPolicy: policyEvidence });
      requireAlive();
      // The guardian owns admission. Only now freeze this Run's actual runtime facts.
      await executionMemory.start({ profileId: currentRuntimePolicy().id, payload, compilation });
      requireAlive();

      try {
        const accepted = await dependencies.queue(
          compilation.sourceWorkflow,
          compilation,
          {
            promptId: initialJob.id,
            beforeSubmit: async () => {
              requireAlive();
              const current = latest();
              if (current.stopRequested) {
                throw new Error("Workflow Package render stopped before submission.");
              }
              resourceAdapter!.assertRunIdentity(payload!, indexedRun);
              const stillOwned = await resourceAdapter!.claim({
                payload: payload!,
                run: indexedRun,
              });
              requireAlive();
              if (stillOwned.outcome !== "already-owned") {
                throw new Error(
                  `Workflow Package ${resourceAdapter!.resourceType} ownership changed before submission (${stillOwned.outcome}).`,
                );
              }
              // Final read-only mechanical guard: exact package revision,
              // source/candidate hashes, slots, declared artifacts, and the
              // reserved per-Run input bytes must still match immediately
              // before POST. The retained lifecycle prevents Cockpit mutation
              // or deletion through terminal history; it cannot observe the
              // later instant when external ComfyUI opens the path.
              const finalCheckpoint = dependencies.assertPrepared({
                runId: initialJob.id,
                evidenceEpoch: payload!.evidenceEpoch,
                compilation,
                resource: payload!.resource,
              });
              await assertCheckpointRunInputs(
                finalCheckpoint,
                dependencies,
                "submission",
                "ready",
                requireAlive,
              );
              if (modelManifest) {
                requireAlive();
                const verified = await dependencies.verifyModels(modelManifest);
                requireAlive();
                submissionModelVerification =
                  assertWorkflowModelDependencyVerificationMatchesManifest(
                    verified,
                    modelManifest,
                  );
              }
              const state: DurableSubmissionState = {
                contractVersion: 1,
                phase: "submitting",
                promptId: initialJob.id,
                candidateGraphSha256: expectedGraphSha256,
                candidateGraph: compilation.workflow,
                ...(submissionModelVerification
                  ? { modelVerification: submissionModelVerification }
                  : {}),
              };
              persistSubmission(state, { workflowPackageHold: null });
              submissionBoundary = true;
            },
          },
        );
        requireAlive();
        if (accepted.promptId !== initialJob.id) {
          const ambiguousState: DurableSubmissionState = {
            contractVersion: 1,
            phase: "ambiguous",
            promptId: initialJob.id,
            candidateGraphSha256: expectedGraphSha256,
            candidateGraph: compilation.workflow,
            ...(submissionModelVerification
              ? { modelVerification: submissionModelVerification }
              : {}),
          };
          persistSubmission(ambiguousState, {
            workflowPackageUnexpectedPrompt: {
              contractVersion: 1,
              promptId: accepted.promptId,
              expectedPromptId: initialJob.id,
              candidateGraphSha256: expectedGraphSha256,
              observedAt: nowIso(dependencies),
            } satisfies DurableUnexpectedPrompt,
            workflowPackageHold: {
              reason: `ComfyUI returned unexpected prompt id ${accepted.promptId}; expected ${initialJob.id}.`,
              observedAt: nowIso(dependencies),
            },
          });
          await dependencies.cancel(accepted.promptId).catch(() => undefined);
          // Do not fall through into ordinary expected-id recovery in this
          // invocation. `unexpectedPrompt` was read before POST, so only a
          // successor can enter the structured two-id reconciliation branch
          // above with the durable protocol violation in view.
          return hold(
            `ComfyUI returned unexpected prompt id ${accepted.promptId}; expected ${initialJob.id}. Reconciliation is pending.`,
          );
        } else {
          const acceptedState: DurableSubmissionState = {
            contractVersion: 1,
            phase: "accepted",
            promptId: initialJob.id,
            candidateGraphSha256: expectedGraphSha256,
            candidateGraph: compilation.workflow,
            ...(submissionModelVerification
              ? { modelVerification: submissionModelVerification }
              : {}),
          };
          persistSubmission(acceptedState);
          // The mutable acceptance cursor is durable before append-only receipt
          // publication, so a crash replays the receipt without re-POSTing.
          dependencies.recordSubmitted({
            runId: initialJob.id,
            evidenceEpoch: payload.evidenceEpoch,
            promptId: initialJob.id,
            compilation,
            resource: payload.resource,
            ...(acceptedState.modelVerification
              ? { modelVerification: acceptedState.modelVerification }
              : {}),
            recordedAt: nowIso(dependencies),
          });
          await dependencies.afterSubmissionAccepted?.();
        }
      } catch (error) {
        if (error instanceof DetachedWorkerError) throw error;
        if (!submissionBoundary) {
          return await terminalFailure(errorMessage(error), latest().stopRequested ? "stopped" : "failed");
        }
        if (durableSubmission(latest())?.phase === "accepted") {
          return hold(
            `ComfyUI accepted the deterministic prompt; receipt replay is pending: ${errorMessage(error)}`,
          );
        }
        if (error instanceof ComfyError && !isComfyPromptSubmissionAmbiguousError(error)) {
          return await terminalFailure(
            errorMessage(error),
            "failed",
            "submission-rejected",
          );
        }
        const ambiguousState: DurableSubmissionState = {
          contractVersion: 1,
          phase: "ambiguous",
          promptId: initialJob.id,
          candidateGraphSha256: expectedGraphSha256,
          candidateGraph: compilation.workflow,
          ...(submissionModelVerification
            ? { modelVerification: submissionModelVerification }
            : {}),
        };
        persistSubmission(ambiguousState, {
          workflowPackageHold: {
            reason: `Submission response is ambiguous: ${errorMessage(error)}`,
            observedAt: nowIso(dependencies),
          },
        });
      }
      checkpoint = dependencies.readCheckpoint({
        runId: initialJob.id,
        evidenceEpoch: payload.evidenceEpoch,
      });
    }

    // A crash after the accepted cursor but before the receipt never POSTs
    // twice. Recompile exact bindings, then idempotently append acceptance.
    let recoveredSubmission = durableSubmission(latest());
    if (
      checkpoint.submitted.state !== "present"
      && recoveredSubmission?.phase === "accepted"
    ) {
      requireAlive();
      dependencies.recordSubmitted({
        runId: initialJob.id,
        evidenceEpoch: payload.evidenceEpoch,
        promptId: initialJob.id,
        compilation,
        resource: payload.resource,
        ...(recoveredSubmission.modelVerification
          ? { modelVerification: recoveredSubmission.modelVerification }
          : {}),
        recordedAt: nowIso(dependencies),
      });
      checkpoint = dependencies.readCheckpoint({
        runId: initialJob.id,
        evidenceEpoch: payload.evidenceEpoch,
      });
    }
    if (checkpoint.submitted.state === "present") publishAcceptedTelemetry();

    let cancelRequested = object(latest().result.workflowPackageCancel)?.requested === true;
    // Consecutive, not cumulative: a blip is tolerated, a trend is not.
    let indeterminateStreak = 0;
    for (;;) {
      requireAlive();
      const current = latest();
      if (current.stopRequested && !cancelRequested) {
        earlyFaceObservation?.stop("Stop requested; unfinished CPU observation cancelled.");
        merge({
          workflowPackageCancel: {
            requested: true,
            requestedAt: nowIso(dependencies),
          },
        });
        cancelRequested = true;
        await dependencies.cancel(initialJob.id).catch(() => undefined);
        requireAlive();
      }

      const observation = await dependencies.observe(initialJob.id);
      requireAlive();
      if (observation.state === "terminal") earlyFaceObservation?.stop("Comfy execution has ended; unfinished CPU observation cancelled.");
      if (observation.state === "active") {
        earlyFaceObservation?.considerStop?.();
        earlyFaceObservation?.tick();
        indeterminateStreak = 0;
        if (current.result.workflowPackageAcceptedPromptAbsence != null) {
          merge({ workflowPackageAcceptedPromptAbsence: null });
        }
        await dependencies.wait(observationWaitMs);
        continue;
      }
      if (observation.state === "indeterminate") {
        /*
         * Not knowing is not the same as something being wrong. This held on the
         * FIRST miss, and the ledger says that was wrong six times out of six:
         * every recorded hold cleared and every one of those Runs succeeded.
         *
         * The producer saw "ComfyUI observation is indeterminate" over an item
         * that rendered perfectly well.
         */
        indeterminateStreak += 1;
        if (indeterminateStreak < INDETERMINATE_OBSERVATION_TOLERANCE) {
          await dependencies.wait(observationWaitMs);
          continue;
        }
        return hold(
          `ComfyUI has not answered a status check for ${indeterminateStreak} consecutive `
            + `attempts: ${observation.error}. The render may still be running; this is what `
            + "the watcher can see, not a verdict on the Run.",
        );
      }
      indeterminateStreak = 0;
      if (observation.state === "absent") {
        if (cancelRequested && recoveredSubmission?.phase === "accepted") {
          if (checkpoint.submitted.state === "present") {
            const failureReceipt = dependencies.recordExecutionFailure({
              runId: initialJob.id,
              evidenceEpoch: payload.evidenceEpoch,
              promptId: initialJob.id,
              failureKind: "execution-failed",
              reason: "Accepted Workflow Package prompt was cancelled and is stably absent.",
              recordedAt: nowIso(dependencies),
            });
            attachRunInputTerminalEvidence(failureReceipt.event.eventId);
          }
          return await terminalFailure("Workflow Package render stopped.", "stopped");
        }
        if (
          recoveredSubmission?.phase === "ambiguous"
          || recoveredSubmission?.phase === "submitting"
        ) {
          return hold(
            "Submission may have crossed the transport boundary; exact prompt is not observable yet.",
          );
        }
        // Accepted, and ComfyUI has neither the prompt nor a history for it.
        // Count the claim; the count is durable because every claim is a fresh
        // call of this function. Only an ACTIVE observation clears it (above);
        // an indeterminate one leaves it untouched, and so does a terminal one,
        // which goes to history below.
        const observedAt = nowIso(dependencies);
        const step = stepAcceptedPromptAbsence(
          parseAcceptedPromptAbsence(current.result.workflowPackageAcceptedPromptAbsence),
          observedAt,
        );
        const { absence } = step;
        merge({ workflowPackageAcceptedPromptAbsence: absence });
        if (step.lost) {
          const lost = acceptedPromptLostReason(step, "Render the item again.");
          if (checkpoint.submitted.state === "present") {
            const failureReceipt = dependencies.recordExecutionFailure({
              runId: initialJob.id,
              evidenceEpoch: payload.evidenceEpoch,
              promptId: initialJob.id,
              failureKind: "execution-failed",
              reason: lost,
              recordedAt: observedAt,
            });
            attachRunInputTerminalEvidence(failureReceipt.event.eventId);
          }
          return await terminalFailure(lost, "failed", WORKFLOW_PACKAGE_EXECUTION_LOST_KIND);
        }
        return hold(
          "Accepted Workflow Package prompt is absent without terminal history evidence "
            + `(${absence.streak} of ${ACCEPTED_PROMPT_ABSENCE_TOLERANCE} checks; it settles as lost `
            + `once ${ACCEPTED_PROMPT_ABSENCE_TOLERANCE} checks span ${ACCEPTED_PROMPT_ABSENCE_MIN_SPAN_MS / 1000}s).`,
        );
      }

      const history = await dependencies.history(initialJob.id);
      requireAlive();
      executionMemory.noteHistory(history);
      const acceptedGraph = compilation.workflow;
      const parity = verifyAcceptedWorkflowPackageHistoryParity({
        expectedSubmittedGraphSha256: expectedGraphSha256,
        acceptedWorkflow: acceptedGraph,
        durableCandidate: recoveredSubmission?.candidateGraph,
        history,
        promptId: initialJob.id,
        checkedAt: nowIso(dependencies),
      });
      if (!parity.ok) {
        if (
          parity.status === "history-unavailable"
          || parity.status === "history-missing"
          || parity.status === "history-malformed"
        ) return hold(parity.message);
        if (checkpoint.submitted.state === "present") {
          const failureReceipt = dependencies.recordExecutionFailure({
            runId: initialJob.id,
            evidenceEpoch: payload.evidenceEpoch,
            promptId: initialJob.id,
            failureKind: parity.status,
            reason: parity.message,
            evidence: parity.hashes as unknown as JsonValue,
            recordedAt: nowIso(dependencies),
          });
          attachRunInputTerminalEvidence(failureReceipt.event.eventId);
        }
        return await terminalFailure(parity.message);
      }

      if (checkpoint.submitted.state !== "present") {
        // An ambiguous prompt id alone proves only presence. Exact terminal
        // history parity is the first fact that proves Comfy accepted these
        // candidate bytes, so only now may the submitted receipt be promoted.
        const acceptedState: DurableSubmissionState = {
          contractVersion: 1,
          phase: "accepted",
          promptId: initialJob.id,
          candidateGraphSha256: expectedGraphSha256,
          candidateGraph: compilation.workflow,
          ...(recoveredSubmission?.modelVerification
            ? { modelVerification: recoveredSubmission.modelVerification }
            : {}),
        };
        persistSubmission(acceptedState);
        dependencies.recordSubmitted({
          runId: initialJob.id,
          evidenceEpoch: payload.evidenceEpoch,
          promptId: initialJob.id,
          compilation,
          resource: payload.resource,
          ...(acceptedState.modelVerification
            ? { modelVerification: acceptedState.modelVerification }
            : {}),
          recordedAt: nowIso(dependencies),
        });
        checkpoint = dependencies.readCheckpoint({
          runId: initialJob.id,
          evidenceEpoch: payload.evidenceEpoch,
        });
        recoveredSubmission = acceptedState;
        publishAcceptedTelemetry();
      }

      const executedReceipt = dependencies.recordExecuted({
        runId: initialJob.id,
        evidenceEpoch: payload.evidenceEpoch,
        promptId: initialJob.id,
        graph: parity.executedWorkflow,
        recordedAt: nowIso(dependencies),
      });
      attachRunInputTerminalEvidence(executedReceipt.event.eventId);
      executionMemory.noteHistory(history, stableJsonSha256(parity.executedWorkflow));
      const executedInputIntegrityFailure = refreshRunInputIntegrityFailure();
      if (executedInputIntegrityFailure) {
        return await terminalFailure(executedInputIntegrityFailure);
      }
      try {
        dependencies.recordExecutedWorkflow({
          jobId: initialJob.id,
          promptId: initialJob.id,
          templateId: payload.package.artifactId,
          workflow: parity.executedWorkflow,
        });
      } catch {
        // Telemetry mirrors are advisory; the append-only receipt is authority.
      }

      const comfyError = executionError(history, initialJob.id);
      if (comfyError) {
        const stopRequested = latest().stopRequested;
        const stopped = comfyError.interrupted && stopRequested;
        const reason = stopped ? "Workflow Package render stopped." : comfyError.reason;
        dependencies.recordOutputFailure({
          runId: initialJob.id,
          evidenceEpoch: payload.evidenceEpoch,
          promptId: initialJob.id,
          role: payload.output.role,
          mediaKind: payload.output.mediaKind,
          cardinality: payload.output.cardinality,
          reason,
          evidence: {
            status: comfyError.interrupted ? "execution-interrupted" : "execution-failed",
            stopRequested,
          },
          recordedAt: nowIso(dependencies),
        });
        return await terminalFailure(reason, stopped ? "stopped" : "failed");
      }

      const resolution = resolveSingleWorkflowPackageOutput({
        history,
        promptId: initialJob.id,
        declaration: declarationFor(compilation, payload),
      });
      if (!resolution.ok) {
        if (
          resolution.status === "history-unavailable"
          || resolution.status === "history-missing"
          || resolution.status === "history-malformed"
        ) return hold(resolution.message);
        dependencies.recordOutputFailure({
          runId: initialJob.id,
          evidenceEpoch: payload.evidenceEpoch,
          promptId: initialJob.id,
          role: payload.output.role,
          mediaKind: payload.output.mediaKind,
          cardinality: payload.output.cardinality,
          reason: resolution.message,
          evidence: {
            status: resolution.status,
            observedCount: resolution.observedCount,
          },
          recordedAt: nowIso(dependencies),
        });
        return await terminalFailure(resolution.message);
      }

      const artifact = await dependencies.identifyArtifact(resolution.output);
      requireAlive();
      dependencies.recordOutput({
        runId: initialJob.id,
        evidenceEpoch: payload.evidenceEpoch,
        promptId: initialJob.id,
        role: payload.output.role,
        mediaKind: payload.output.mediaKind,
        cardinality: payload.output.cardinality,
        artifact: {
          sha256: artifact.sha256,
          byteLength: artifact.byteLength,
          locator: resolution.output,
        },
        recordedAt: nowIso(dependencies),
      });
      const output: DurableOutputState = {
        contractVersion: 1,
        role: payload.output.role,
        mediaKind: payload.output.mediaKind,
        cardinality: payload.output.cardinality,
        ref: resolution.output,
        sha256: artifact.sha256,
        byteLength: artifact.byteLength,
      };
      merge({ workflowPackageOutput: output });
      await dependencies.afterOutputReceipt?.();
      return await settleOutput(output);
    }
  } catch (error) {
    if (error instanceof DetachedWorkerError) return "detached";
    if (submissionBoundary) return hold(`Workflow Package recovery paused: ${errorMessage(error)}`);
    try {
      return await terminalFailure(errorMessage(error));
    } catch (terminalError) {
      return terminalError instanceof DetachedWorkerError ? "detached" : "held";
    }
  } finally {
    earlyFaceObservation?.dispose();
    executionMemory?.dispose();
    clearInterval(heartbeat);
    // Assignment occurs inside acquireGpuLease's async closure, which TS does
    // not include in its outer control-flow narrowing.
    const finalGpuLease = gpuLease as HeavyGpuLease | null;
    if (finalGpuLease && terminalized) finalGpuLease.release();
    // Before POST, a detached/failed attempt has no external work to protect.
    if (finalGpuLease && !submissionBoundary && !terminalized) finalGpuLease.release();
    // After `submitting`, retain the shared slot. The successor generation can
    // atomically reclaim this exact Run; unrelated work must remain blocked.
  }
}
