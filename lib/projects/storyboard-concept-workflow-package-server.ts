import "server-only";

import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  latestWorkflowPackageJobForResource,
  listActiveGpuJobs,
  stopWorkflowPackageJobAdmission,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import {
  claimStoryboardConceptRender,
  failStoryboardConceptRender,
  getStoryboardBoard,
} from "@/lib/projects/store";
import { storyboardConceptEngineHardwareRefusal, type StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  storyboardConceptPackageFor,
  STORYBOARD_CONCEPT_RESOURCE_TYPE,
  createStoryboardConceptPreviewPayload,
} from "@/lib/projects/storyboard-concept-workflow-package-contract";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "@/lib/projects/workflow-package-job-contract";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";

/**
 * THE CONCEPT LANE'S ADMISSION AND PROJECTION (#118). The shape of the panel
 * sketch lane: a pure read for the projection; an admission that compiles
 * the pinned package, prepares the receipt, claims the concept on the board
 * under the run's id, activates the durable job and wakes the worker. Only
 * the worker advances or settles a Run; adoption lands through the resource
 * adapter onto the board's concept.
 */
export type StoryboardConceptPreviewPhase = "idle" | "queued" | "rendering" | "completed" | "failed";

export interface StoryboardConceptPreviewProjection {
  readonly phase: StoryboardConceptPreviewPhase;
  readonly concept: StoryboardConceptV1;
  readonly runId: string | null;
  readonly error: string | null;
  /** The active Run, else the latest: its ledger status and times, for the status window. */
  readonly run: StoryboardConceptPreviewRun | null;
  /** While queued: the GPU jobs ahead of this Run in the one-at-a-time ledger. */
  readonly waiting: { readonly ahead: number; readonly rendering: boolean } | null;
}

export interface StoryboardConceptPreviewRun {
  readonly id: string;
  readonly promptId: string | null;
  readonly status: JobRecord["status"];
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

export class StoryboardConceptAdmissionError extends Error {
  readonly code: "not-found" | "active-run" | "source-conflict" | "package-unavailable" | "admission-held" | "internal";
  readonly status: number;
  readonly projection: StoryboardConceptPreviewProjection | null;

  constructor(input: {
    code: StoryboardConceptAdmissionError["code"];
    message: string;
    status: number;
    projection?: StoryboardConceptPreviewProjection | null;
    cause?: unknown;
  }) {
    super(input.message, input.cause ? { cause: input.cause } : undefined);
    this.name = "StoryboardConceptAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
  }
}

export interface StoryboardConceptPreviewDependencies {
  getBoard: typeof getStoryboardBoard;
  activeJob: typeof activeWorkflowPackageJobForResource;
  latestJob: typeof latestWorkflowPackageJobForResource;
  compile: typeof compileWorkflowPackage;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  claimConcept: typeof claimStoryboardConceptRender;
  failConcept: typeof failStoryboardConceptRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  /** Every non-terminal job in the GPU ledger, oldest first. */
  activeGpuJobs: typeof listActiveGpuJobs;
  ensureWorker(): void;
  /** The machine's hardware profile, for engines whose weights live on one machine. */
  hardwareProfileId(): string;
}

const DEPENDENCIES: StoryboardConceptPreviewDependencies = {
  getBoard: getStoryboardBoard,
  activeJob: activeWorkflowPackageJobForResource,
  latestJob: latestWorkflowPackageJobForResource,
  compile: compileWorkflowPackage,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  claimConcept: claimStoryboardConceptRender,
  failConcept: failStoryboardConceptRender,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
  getJob,
  activeGpuJobs: listActiveGpuJobs,
  ensureWorker: ensureGpuJobWorker,
  hardwareProfileId: () => currentRuntimePolicy().id,
};

async function findConcept(
  projectId: string,
  conceptId: string,
  dependencies: StoryboardConceptPreviewDependencies,
): Promise<StoryboardConceptV1 | null> {
  const board = await dependencies.getBoard(projectId);
  return board?.concepts?.find((concept) => concept.id === conceptId) ?? null;
}

function phaseFor(concept: StoryboardConceptV1, job: JobRecord | null): StoryboardConceptPreviewPhase {
  if (job) {
    if (job.status === "running" || job.status === "claimed") return "rendering";
    if (job.status === "queued" || job.status === "admitting") return "queued";
  }
  if (concept.renderError) return "failed";
  return concept.art ? "completed" : "idle";
}

async function projectionOrNull(
  projectId: string,
  conceptId: string,
  dependencies: StoryboardConceptPreviewDependencies,
): Promise<StoryboardConceptPreviewProjection | null> {
  const concept = await findConcept(projectId, conceptId, dependencies);
  if (!concept) return null;
  const active = dependencies.activeJob(STORYBOARD_CONCEPT_RESOURCE_TYPE, conceptId);
  const latest = active ?? dependencies.latestJob(STORYBOARD_CONCEPT_RESOURCE_TYPE, conceptId);
  const phase = phaseFor(concept, active);
  return {
    phase,
    concept,
    runId: active?.id ?? concept.artRunId ?? latest?.id ?? null,
    error: concept.renderError,
    run: latest
      ? { id: latest.id, promptId: latest.promptId, status: latest.status, createdAt: latest.createdAt, startedAt: latest.startedAt, finishedAt: latest.finishedAt }
      : null,
    waiting: phase === "queued" && active ? waitingFor(active, dependencies.activeGpuJobs()) : null,
  };
}

/** Ahead of a queued Run: the GPU job holding the card now, and every GPU job queued before it. A batch parent only orchestrates its stages. */
function waitingFor(job: JobRecord, ledger: readonly JobRecord[]): { readonly ahead: number; readonly rendering: boolean } {
  const others = ledger.filter((entry) => entry.id !== job.id && entry.jobClass === "gpu" && entry.kind !== "render-batch");
  const holding = others.filter((entry) => entry.status === "claimed" || entry.status === "running");
  const before = others.filter((entry) => entry.status !== "claimed" && entry.status !== "running" && entry.createdAt < job.createdAt);
  return { ahead: holding.length + before.length, rendering: holding.length > 0 };
}

/** A pure read. Only the durable worker advances or settles a Run. */
export async function projectStoryboardConceptPreview(
  projectId: string,
  conceptId: string,
  dependencyOverrides: Partial<StoryboardConceptPreviewDependencies> = {},
): Promise<StoryboardConceptPreviewProjection | null> {
  return projectionOrNull(projectId, conceptId, { ...DEPENDENCIES, ...dependencyOverrides });
}

function admissionFailureReason(outcome: string): string {
  switch (outcome) {
    case "missing": return "The concept no longer exists.";
    case "busy": return "Another Run already owns this concept.";
    case "diverged": return "The concept changed after this Run was prepared. Try again.";
    default: return `The concept could not be claimed (${outcome}).`;
  }
}

export async function admitStoryboardConceptPreview(
  input: { readonly projectId: string; readonly conceptId: string },
  dependencyOverrides: Partial<StoryboardConceptPreviewDependencies> = {},
): Promise<StoryboardConceptPreviewProjection> {
  const dependencies = { ...DEPENDENCIES, ...dependencyOverrides };
  const concept = await findConcept(input.projectId, input.conceptId, dependencies);
  if (!concept) {
    throw new StoryboardConceptAdmissionError({ code: "not-found", message: "Concept not found.", status: 404 });
  }
  if (dependencies.activeJob(STORYBOARD_CONCEPT_RESOURCE_TYPE, concept.id)) {
    throw new StoryboardConceptAdmissionError({
      code: "active-run", message: "This concept is already being drawn.", status: 409,
      projection: await projectionOrNull(input.projectId, concept.id, dependencies),
    });
  }

  /* An engine whose weights are not on this machine is refused by name before anything compiles (2026-09-15). */
  const hardwareRefusal = storyboardConceptEngineHardwareRefusal(concept.engine ?? "z-image-turbo", dependencies.hardwareProfileId());
  if (hardwareRefusal) {
    throw new StoryboardConceptAdmissionError({ code: "source-conflict", message: hardwareRefusal, status: 409 });
  }

  let payload;
  try {
    payload = createStoryboardConceptPreviewPayload({ projectId: input.projectId, concept });
  } catch (error) {
    throw new StoryboardConceptAdmissionError({
      code: "source-conflict",
      message: error instanceof Error ? error.message : "The concept is not drawable.",
      status: 409, cause: error,
    });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({
      ...storyboardConceptPackageFor(concept),
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new StoryboardConceptAdmissionError({
      code: "package-unavailable",
      message: `The pinned concept Workflow Package is unavailable: ${error instanceof Error ? error.message : "unknown catalog error"}`,
      status: 503, cause: error,
    });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      resourceType: STORYBOARD_CONCEPT_RESOURCE_TYPE,
      resourceId: concept.id,
      projectId: input.projectId,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        return dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
        });
      },
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes("ACTIVE_JOB_EXISTS") || error.message.includes("MAINTENANCE_IN_PROGRESS"))) {
      throw new StoryboardConceptAdmissionError({
        code: "active-run",
        message: error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Project maintenance is active; no concept Run was created."
          : "This concept is already being drawn.",
        status: 409,
        projection: await projectionOrNull(input.projectId, concept.id, dependencies),
        cause: error,
      });
    }
    /* The cause rides in the message: a 500 that says only "could not be initialized" cost a debugging round on 2026-09-02. */
    throw new StoryboardConceptAdmissionError({
      code: "internal",
      message: `The concept Run could not be initialized: ${error instanceof Error ? error.message : String(error)}`,
      status: 500,
      cause: error,
    });
  }

  const identity = { id: job.id, resourceType: job.resourceType!, resourceId: job.resourceId! };
  let claim;
  try {
    claim = await dependencies.claimConcept(input.projectId, concept.id, job.id, payload.resource.sourceSha256);
  } catch (error) {
    try { dependencies.ensureWorker(); } catch { /* the admitting Run is the cursor */ }
    throw new StoryboardConceptAdmissionError({
      code: "admission-held",
      message: "The concept Run is durably prepared, but ownership could not be verified yet.",
      status: 503,
      projection: await projectionOrNull(input.projectId, concept.id, dependencies),
      cause: error,
    });
  }
  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = admissionFailureReason(claim.outcome);
    dependencies.failAdmission(identity, reason);
    throw new StoryboardConceptAdmissionError({
      code: claim.outcome === "missing" ? "not-found" : "source-conflict",
      message: reason,
      status: claim.outcome === "missing" ? 404 : 409,
      projection: await projectionOrNull(input.projectId, concept.id, dependencies),
    });
  }

  let activated = dependencies.activate(identity);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    const mine = replay?.kind === "workflow-package"
      && replay.resourceType === identity.resourceType
      && replay.resourceId === identity.resourceId;
    if (mine && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")) {
      activated = replay;
    } else if (mine && replay.status === "admitting" && replay.stopRequested) {
      const reason = "The concept Run was stopped before activation.";
      await dependencies.failConcept(input.projectId, concept.id, job.id, reason);
      dependencies.stopAdmission(identity);
      throw new StoryboardConceptAdmissionError({
        code: "source-conflict", message: reason, status: 409,
        projection: await projectionOrNull(input.projectId, concept.id, dependencies),
      });
    }
  }
  if (!activated) {
    const reason = "The concept Run could not activate its initialized receipt.";
    await dependencies.failConcept(input.projectId, concept.id, job.id, reason);
    dependencies.failAdmission(identity, reason);
    throw new StoryboardConceptAdmissionError({
      code: "source-conflict", message: reason, status: 409,
      projection: await projectionOrNull(input.projectId, concept.id, dependencies),
    });
  }

  try { dependencies.ensureWorker(); } catch { /* durable queue ownership is authoritative */ }
  const projection = await projectionOrNull(input.projectId, concept.id, dependencies);
  if (!projection) {
    throw new StoryboardConceptAdmissionError({ code: "admission-held", message: "The queued concept Run exists, but its projection is unavailable.", status: 503 });
  }
  return projection;
}
