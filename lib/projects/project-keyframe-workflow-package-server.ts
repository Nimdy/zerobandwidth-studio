import "server-only";

import {
  compileWorkflowPackage,
  type WorkflowPackageBinding,
} from "@/lib/comfy/workflow-package-server";
import {
  activateWorkflowPackageJob,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  stopWorkflowPackageJobAdmission,
  type JobRecord,
  type JobStatus,
} from "@/lib/projects/gpu-job-store";
import {
  createProjectKeyframeWorkflowPackagePayload,
  PROJECT_KEYFRAME_PACKAGE_ID,
  PROJECT_KEYFRAME_PACKAGE_REVISION,
  PROJECT_KEYFRAME_RESOURCE_TYPE,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  projectProjectKeyframeWorkflowPackageRunIdentity,
} from "@/lib/projects/project-keyframe-workflow-package-union";
import {
  createProjectKeyframeWorkflowPackageSourceSnapshot,
  ProjectKeyframeWorkflowPackageSourceError,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import { resolvePromptAuthorshipEvidence } from "@/lib/projects/prompt-authorship-evidence-server";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import {
  claimProjectKeyframeRender,
  failProjectKeyframeRender,
  getProjectReadOnly,
} from "@/lib/projects/store";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import type { Shot } from "@/lib/projects/types";
import {
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest,
  assertWorkflowPackageJobResourceIdentity,
} from "@/lib/projects/workflow-package-job-contract";
import { readWorkflowPackageJobsForScope } from "@/lib/projects/workflow-package-job-read-store";

export type ProjectKeyframeWorkflowPackagePhase =
  | "idle"
  | "admitting"
  | "queued"
  | "rendering"
  | "completed"
  | "failed"
  | "held";

export interface ProjectKeyframeWorkflowPackageRunProjection {
  readonly id: string;
  readonly status: JobStatus;
  readonly promptId: string | null;
  readonly packageId: string | null;
  readonly revisionId: string | null;
  readonly recipeId: string | null;
  readonly recipeVersion: string | null;
  readonly bindings: readonly WorkflowPackageBinding[];
  readonly error: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly receiptPath: string;
}

export interface ProjectKeyframeWorkflowPackageProjection {
  readonly phase: ProjectKeyframeWorkflowPackagePhase;
  readonly projectId: string;
  readonly shot: Shot;
  readonly run: ProjectKeyframeWorkflowPackageRunProjection | null;
  readonly runId: string | null;
  /** Audit cursor only; it never claims that this attempt owns current media. */
  readonly latestAttempt: {
    readonly runId: string;
    readonly status: JobStatus;
    readonly receiptPath: string;
    readonly createdAt: string;
    readonly finishedAt: string | null;
    readonly error: string | null;
  } | null;
  readonly error: string | null;
}

export class ProjectKeyframeWorkflowPackageAdmissionError extends Error {
  readonly status: number;
  readonly code:
    | "not-found"
    | "active-run"
    | "source-conflict"
    | "admission-held"
    | "package-unavailable"
    | "internal";
  readonly projection: ProjectKeyframeWorkflowPackageProjection | null;
  /** Durable evidence cursor, even when the mutable Shot no longer links it. */
  readonly runId: string | null;

  constructor(input: {
    code: ProjectKeyframeWorkflowPackageAdmissionError["code"];
    message: string;
    status: number;
    projection?: ProjectKeyframeWorkflowPackageProjection | null;
    runId?: string | null;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "ProjectKeyframeWorkflowPackageAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
    this.runId = input.runId ?? input.projection?.runId ?? null;
  }
}

export interface ProjectKeyframeWorkflowPackageProjectionDependencies {
  getProject: typeof getProjectReadOnly;
  readJobs: typeof readWorkflowPackageJobsForScope;
}

export interface ProjectKeyframeWorkflowPackageAdmissionDependencies
  extends ProjectKeyframeWorkflowPackageProjectionDependencies {
  compile: typeof compileWorkflowPackage;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  resolveAuthorship: typeof resolvePromptAuthorshipEvidence;
  claimShot: typeof claimProjectKeyframeRender;
  failShot: typeof failProjectKeyframeRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  ensureWorker(): void;
}

const PROJECTION_DEPENDENCIES: ProjectKeyframeWorkflowPackageProjectionDependencies = {
  getProject: getProjectReadOnly,
  readJobs: readWorkflowPackageJobsForScope,
};

const ADMISSION_DEPENDENCIES: ProjectKeyframeWorkflowPackageAdmissionDependencies = {
  ...PROJECTION_DEPENDENCIES,
  compile: compileWorkflowPackage,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  resolveAuthorship: resolvePromptAuthorshipEvidence,
  claimShot: claimProjectKeyframeRender,
  failShot: failProjectKeyframeRender,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
  getJob,
  ensureWorker: ensureGpuJobWorker,
};

function exactRowScope(job: JobRecord, projectId: string, shotId: string): boolean {
  return job.kind === "workflow-package"
    && job.projectId === projectId
    && job.shotId === shotId
    && job.stage === "keyframe"
    && job.resourceType === PROJECT_KEYFRAME_RESOURCE_TYPE
    && job.resourceId === shotId;
}

function jobIdentity(job: JobRecord): { id: string; resourceType: string; resourceId: string } {
  if (
    job.resourceType !== PROJECT_KEYFRAME_RESOURCE_TYPE
    || typeof job.resourceId !== "string"
    || job.resourceId.length === 0
  ) {
    throw new Error("The Workflow Package Run has no exact project-keyframe identity.");
  }
  return { id: job.id, resourceType: job.resourceType, resourceId: job.resourceId };
}

function runProjection(
  job: JobRecord,
  projectId: string,
  shotId: string,
): {
  run: ProjectKeyframeWorkflowPackageRunProjection;
  payloadError: string | null;
} {
  let packageId: string | null = null;
  let revisionId: string | null = null;
  let recipeId: string | null = null;
  let recipeVersion: string | null = null;
  let bindings: readonly WorkflowPackageBinding[] = [];
  let payloadError: string | null = null;
  try {
    if (!exactRowScope(job, projectId, shotId)) {
      throw new Error("The project-keyframe Run row does not own this exact project Shot.");
    }
    const payload = projectProjectKeyframeWorkflowPackageRunIdentity(
      job.payload,
      {
        id: job.id,
        projectId: job.projectId,
        shotId: job.shotId,
        stage: job.stage,
        resourceType: job.resourceType!,
        resourceId: job.resourceId!,
      },
    );
    assertWorkflowPackageJobResourceIdentity(payload, job);
    packageId = payload.package.artifactId;
    revisionId = payload.package.expectedRevisionId;
    recipeId = payload.recipe.id;
    recipeVersion = payload.recipe.version;
    bindings = payload.bindings.map((binding) => ({ ...binding }));
  } catch (error) {
    payloadError = error instanceof Error
      ? error.message
      : "The durable project-keyframe Workflow Package payload is invalid.";
  }
  return {
    run: {
      id: job.id,
      status: job.status,
      promptId: job.promptId,
      packageId,
      revisionId,
      recipeId,
      recipeVersion,
      bindings,
      error: job.lastError,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      receiptPath: `/runs/${encodeURIComponent(job.id)}`,
    },
    payloadError,
  };
}

function relevantTerminalJob(shot: Shot, latest: JobRecord | null): JobRecord | null {
  if (!latest) return null;
  if (shot.promptId === latest.id || (shot.keyframeRunId ?? null) === latest.id) {
    return latest;
  }
  // Failed project-keyframe Runs deliberately have no mutable Shot backlink.
  // Never attach a merely-latest failure receipt to unrelated later Shot state.
  return null;
}

function latestAttemptProjection(
  job: JobRecord | null,
  projectId: string,
  shotId: string,
): ProjectKeyframeWorkflowPackageProjection["latestAttempt"] {
  if (!job || !exactRowScope(job, projectId, shotId)) return null;
  return {
    runId: job.id,
    status: job.status,
    receiptPath: `/runs/${encodeURIComponent(job.id)}`,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    error: job.lastError,
  };
}

function workflowPackageHold(job: JobRecord):
  | { kind: "none" }
  | { kind: "held"; reason: string }
  | { kind: "malformed"; reason: string } {
  const hold = job.result.workflowPackageHold;
  if (hold === undefined || hold === null) return { kind: "none" };
  if (
    typeof hold === "object"
    && !Array.isArray(hold)
    && typeof (hold as Record<string, unknown>).reason === "string"
    && ((hold as Record<string, unknown>).reason as string).trim().length > 0
  ) {
    return {
      kind: "held",
      reason: ((hold as Record<string, unknown>).reason as string).trim(),
    };
  }
  return {
    kind: "malformed",
    reason: "The durable Workflow Package hold evidence is malformed.",
  };
}

function phaseFor(
  shot: Shot,
  job: JobRecord | null,
  payloadError: string | null,
): { phase: ProjectKeyframeWorkflowPackagePhase; error: string | null } {
  if (payloadError) return { phase: "held", error: payloadError };
  if (!job) {
    if (shot.promptId) {
      return {
        phase: "held",
        error: "This Shot cites render ownership without a matching durable Workflow Package Run.",
      };
    }
    if (shot.status === "failed" && shot.stage === "failed") {
      return {
        phase: "held",
        error: "This Shot is failed, but no project-keyframe Run proves which lane failed.",
      };
    }
    return { phase: shot.keyframe ? "completed" : "idle", error: null };
  }
  if (job.status === "admitting") {
    if (shot.promptId === null) return { phase: "admitting", error: null };
    return shot.promptId === job.id
      && shot.status === "queued"
      && shot.stage === "keyframe"
      ? { phase: "admitting", error: null }
      : {
          phase: "held",
          error: "The admitting Run and Shot lifecycle do not prove the same active owner.",
        };
  }
  const hold = workflowPackageHold(job);
  if (hold.kind !== "none") {
    return { phase: "held", error: hold.reason };
  }
  if (job.status === "queued") {
    return shot.promptId === job.id
      && (shot.status === "queued" || shot.status === "rendering")
      && shot.stage === "keyframe"
      ? { phase: "queued", error: null }
      : { phase: "held", error: "The queued Run no longer owns this Shot." };
  }
  if (job.status === "claimed" || job.status === "running") {
    return shot.promptId === job.id
      && (shot.status === "queued" || shot.status === "rendering")
      && shot.stage === "keyframe"
      ? { phase: "rendering", error: null }
      : { phase: "held", error: "The active Run no longer owns this Shot." };
  }
  if (job.status === "succeeded") {
    return shot.promptId === null
      && (shot.keyframeRunId ?? null) === job.id
      && shot.keyframe !== null
      ? { phase: "completed", error: null }
      : {
          phase: "held",
          error: "The completed Run is not bound to the Shot's current keyframe.",
        };
  }
  if (
    shot.promptId === null
    && shot.status === "failed"
    && shot.stage === "failed"
  ) {
    return {
      phase: "failed",
      error: shot.error ?? job.lastError ?? (
        job.status === "stopped"
          ? "Project keyframe render stopped."
          : "Project keyframe render failed."
      ),
    };
  }
  return {
    phase: "held",
    error: "The terminal Run did not release its exact project-keyframe ownership.",
  };
}

/** Pure Project + Shot + durable Run projection. It never advances work. */
export async function projectProjectKeyframeWorkflowPackage(
  projectId: string,
  shotId: string,
  dependencyOverrides: Partial<ProjectKeyframeWorkflowPackageProjectionDependencies> = {},
): Promise<ProjectKeyframeWorkflowPackageProjection | null> {
  const dependencies = { ...PROJECTION_DEPENDENCIES, ...dependencyOverrides };
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (!project || !shot) return null;
  const jobs = dependencies.readJobs({
    projectId,
    shotId,
    stage: "keyframe",
    resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE,
    resourceId: shotId,
  });
  const active = jobs.active;
  const latest = active ? null : jobs.latest;
  const job = active ?? relevantTerminalJob(shot, latest);
  const projected = job ? runProjection(job, projectId, shotId) : null;
  const state = phaseFor(shot, job, projected?.payloadError ?? jobs.error ?? null);
  return {
    phase: state.phase,
    projectId,
    shot,
    run: projected?.run ?? null,
    runId: projected?.run.id ?? null,
    latestAttempt: latestAttemptProjection(jobs.latest, projectId, shotId),
    error: state.error,
  };
}

async function projectionOrNull(
  projectId: string,
  shotId: string,
  dependencies: ProjectKeyframeWorkflowPackageAdmissionDependencies,
): Promise<ProjectKeyframeWorkflowPackageProjection | null> {
  return projectProjectKeyframeWorkflowPackage(projectId, shotId, dependencies);
}

/** POST-only projection for a Run whose id is known from this admission attempt. */
async function projectionForKnownJob(
  projectId: string,
  shotId: string,
  job: JobRecord,
  dependencies: ProjectKeyframeWorkflowPackageAdmissionDependencies,
): Promise<ProjectKeyframeWorkflowPackageProjection | null> {
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (!project || !shot) return null;
  const projected = runProjection(job, projectId, shotId);
  const state = phaseFor(shot, job, projected.payloadError);
  return {
    phase: state.phase,
    projectId,
    shot,
    run: projected.run,
    runId: projected.run.id,
    latestAttempt: latestAttemptProjection(job, projectId, shotId),
    error: state.error,
  };
}

async function safeKnownProjection(
  projectId: string,
  shotId: string,
  job: JobRecord,
  dependencies: ProjectKeyframeWorkflowPackageAdmissionDependencies,
): Promise<ProjectKeyframeWorkflowPackageProjection | null> {
  try {
    return await projectionForKnownJob(projectId, shotId, job, dependencies);
  } catch {
    return null;
  }
}

function kickAdmissionReconciler(
  dependencies: ProjectKeyframeWorkflowPackageAdmissionDependencies,
): void {
  try {
    dependencies.ensureWorker();
  } catch {
    // The durable admitting/active row remains the recovery cursor.
  }
}

async function releaseExactShotOwner(
  projectId: string,
  shotId: string,
  job: JobRecord,
  reason: string,
  dependencies: ProjectKeyframeWorkflowPackageAdmissionDependencies,
): Promise<void> {
  const cleanup = await dependencies.failShot(projectId, shotId, job.id, reason);
  if (cleanup.outcome === "stale" && cleanup.shot?.promptId === job.id) {
    throw new Error(
      "The exact project-keyframe Run still owns the Shot after cleanup.",
    );
  }
}

type AdmissionSettlement =
  | { kind: "terminal"; job: JobRecord }
  | { kind: "completed"; projection: ProjectKeyframeWorkflowPackageProjection }
  | { kind: "held"; job: JobRecord | null; cause?: unknown };

async function settleAdmissionAfterRelease(input: {
  projectId: string;
  shotId: string;
  job: JobRecord;
  identity: { id: string; resourceType: string; resourceId: string };
  next: "failed" | "stopped";
  reason: string;
  dependencies: ProjectKeyframeWorkflowPackageAdmissionDependencies;
}): Promise<AdmissionSettlement> {
  const { projectId, shotId, job, identity, next, reason, dependencies } = input;
  let transitioned: JobRecord | null;
  try {
    transitioned = next === "stopped"
      ? dependencies.stopAdmission(identity)
      : dependencies.failAdmission(identity, reason);
  } catch (cause) {
    kickAdmissionReconciler(dependencies);
    return { kind: "held", job, cause };
  }
  if (
    transitioned
    && exactRowScope(transitioned, projectId, shotId)
    && (transitioned.status === "failed" || transitioned.status === "stopped")
  ) {
    return { kind: "terminal", job: transitioned };
  }

  let replay: JobRecord | null;
  try {
    replay = dependencies.getJob(job.id);
  } catch (cause) {
    kickAdmissionReconciler(dependencies);
    return { kind: "held", job, cause };
  }
  if (!replay || !exactRowScope(replay, projectId, shotId)) {
    kickAdmissionReconciler(dependencies);
    return { kind: "held", job: replay };
  }
  if (replay.status === "succeeded") {
    const projection = await safeKnownProjection(
      projectId,
      shotId,
      replay,
      dependencies,
    );
    if (projection?.phase === "completed") {
      return { kind: "completed", projection };
    }
    return { kind: "held", job: replay };
  }
  if (replay.status === "failed" || replay.status === "stopped") {
    return { kind: "terminal", job: replay };
  }
  kickAdmissionReconciler(dependencies);
  return { kind: "held", job: replay };
}

async function admissionHeld(input: {
  projectId: string;
  shotId: string;
  job: JobRecord;
  message: string;
  dependencies: ProjectKeyframeWorkflowPackageAdmissionDependencies;
  cause?: unknown;
}): Promise<ProjectKeyframeWorkflowPackageAdmissionError> {
  return new ProjectKeyframeWorkflowPackageAdmissionError({
    code: "admission-held",
    message: input.message,
    status: 503,
    projection: await safeKnownProjection(
      input.projectId,
      input.shotId,
      input.job,
      input.dependencies,
    ),
    runId: input.job.id,
    cause: input.cause,
  });
}

function admissionFailureReason(outcome: string): string {
  switch (outcome) {
    case "missing":
      return "The project or Shot was deleted while its keyframe Run was being admitted.";
    case "diverged":
      return "The Shot source changed while its keyframe Run was being admitted.";
    case "busy":
      return "Another Run already owns this Shot.";
    default:
      return `The project-keyframe Workflow Package claim failed (${outcome}).`;
  }
}

export interface AdmitProjectKeyframeWorkflowPackageInput {
  readonly projectId: string;
  readonly shotId: string;
  /**
   * The batch that owns this Run, when one does.
   *
   * Job-ledger metadata, not part of any hashed surface: the source snapshot,
   * the receipt and the package SHA are all unchanged by it. It exists because
   * `batchOwnsRenderJob` refuses a job whose `parentId` is not the batch, so a
   * batch-admitted keyframe with no parent is disowned on its first poll.
   *
   * Threading it is what lets a batch use the SOVEREIGN keyframe lane. Before
   * this the batch called `enqueueRenderStageJob`, which 409s on
   * `UNPACKAGED_GENERATION_ENABLED` for the keyframe stage -- so the fence on
   * batch production was not a policy choice, it was structural.
   */
  readonly parentId?: string;
}

/**
 * Compile exact Shot evidence, reserve a project-scoped durable Run, claim the
 * Shot by source CAS, then activate the guarded generic package worker.
 */
export async function admitProjectKeyframeWorkflowPackage(
  input: AdmitProjectKeyframeWorkflowPackageInput,
  dependencyOverrides: Partial<ProjectKeyframeWorkflowPackageAdmissionDependencies> = {},
): Promise<ProjectKeyframeWorkflowPackageProjection> {
  const dependencies = { ...ADMISSION_DEPENDENCIES, ...dependencyOverrides };
  const project = await dependencies.getProject(input.projectId);
  const shot = project?.shots.find((candidate) => candidate.id === input.shotId) ?? null;
  if (!project || !shot) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "not-found",
      message: "Project or Shot not found.",
      status: 404,
    });
  }

  const active = dependencies.readJobs({
    projectId: project.id,
    shotId: shot.id,
    stage: "keyframe",
    resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE,
    resourceId: shot.id,
  }).active;
  if (active) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "active-run",
      message: "A project-keyframe Run is already active for this Shot.",
      status: 409,
      projection: await projectionOrNull(project.id, shot.id, dependencies),
    });
  }

  /*
   * The Scene Builder's direct-continuation prompt sync ran here until
   * 2026-09-01 (#61). Its only producer was the adopt path that wrote Shots
   * with `sceneBuilderProvenance`; that path writes panels onto the board now,
   * so the hook had nothing left to prepare and was deleted with it.
   */
  const sourceProject: typeof project | null = project;
  const sourceShot = sourceProject.shots.find((candidate) => candidate.id === shot.id) ?? null;
  if (!sourceProject || !sourceShot) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "not-found",
      message: "Project or Shot not found after Scene Builder prompt preparation.",
      status: 404,
    });
  }

  let payload;
  try {
    const source = createProjectKeyframeWorkflowPackageSourceSnapshot(sourceProject, sourceShot);
    const promptAuthorship = await dependencies.resolveAuthorship(sourceProject.id, sourceShot);
    payload = createProjectKeyframeWorkflowPackagePayload({ source, promptAuthorship });
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "source-conflict",
      message: error instanceof Error ? error.message : "The project-keyframe source is invalid.",
      status: 409,
      cause: error,
    });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({
      artifactId: PROJECT_KEYFRAME_PACKAGE_ID,
      expectedRevisionId: PROJECT_KEYFRAME_PACKAGE_REVISION,
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
      payload,
      compilation,
    );
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "package-unavailable",
      message: `The pinned project-keyframe Workflow Package is unavailable: ${
        error instanceof Error ? error.message : "unknown catalog error"
      }`,
      status: 503,
      cause: error,
    });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      projectId: project.id,
      shotId: sourceShot.id,
      stage: "keyframe",
      resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE,
      resourceId: sourceShot.id,
      ...(input.parentId ? { parentId: input.parentId } : {}),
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
    if (error instanceof Error && (
      error.message.includes("ACTIVE_JOB_EXISTS")
      || error.message.includes("MAINTENANCE_IN_PROGRESS")
    )) {
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "active-run",
        message: error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Project maintenance is active; no project-keyframe Run was created."
          : "A render Run is already active for this Shot.",
        status: 409,
        projection: await projectionOrNull(project.id, shot.id, dependencies),
        cause: error,
      });
    }
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "internal",
      message: "The project-keyframe Workflow Package Run could not be initialized.",
      status: 500,
      cause: error,
    });
  }

  const identity = jobIdentity(job);
  let claim;
  try {
    claim = await dependencies.claimShot(
      project.id,
      sourceShot.id,
      job.id,
      payload.resource.sourceSha256,
    );
  } catch (error) {
    kickAdmissionReconciler(dependencies);
    throw await admissionHeld({
      projectId: project.id,
      shotId: sourceShot.id,
      job,
      message: "The keyframe Run is prepared, but exact Shot ownership could not be verified yet.",
      dependencies,
      cause: error,
    });
  }

  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = admissionFailureReason(claim.outcome);
    try {
      // A startup reconciler may have claimed this exact Shot between the HTTP
      // thread's snapshot and CAS result. Release only this Run before making
      // its ledger row terminal; otherwise a failed row could own the Shot.
      await releaseExactShotOwner(project.id, shot.id, job, reason, dependencies);
    } catch (error) {
      kickAdmissionReconciler(dependencies);
      throw await admissionHeld({
        projectId: project.id,
        shotId: shot.id,
        job,
        message: `${reason} Exact Shot cleanup could not be verified yet.`,
        dependencies,
        cause: error,
      });
    }
    const settlement = await settleAdmissionAfterRelease({
      projectId: project.id,
      shotId: shot.id,
      job,
      identity,
      next: "failed",
      reason,
      dependencies,
    });
    if (settlement.kind === "completed") return settlement.projection;
    if (settlement.kind === "held") {
      throw await admissionHeld({
        projectId: project.id,
        shotId: shot.id,
        job: settlement.job && exactRowScope(settlement.job, project.id, shot.id)
          ? settlement.job
          : job,
        message: `${reason} The durable Run transition could not be verified.`,
        dependencies,
        cause: settlement.cause,
      });
    }
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: claim.outcome === "missing" ? "not-found" : "source-conflict",
      message: reason,
      status: claim.outcome === "missing" ? 404 : 409,
      projection: await safeKnownProjection(
        project.id,
        shot.id,
        settlement.job,
        dependencies,
      ),
      runId: job.id,
    });
  }

  let activated: JobRecord | null = null;
  let activationCause: unknown;
  try {
    activated = dependencies.activate(identity);
  } catch (error) {
    activationCause = error;
  }
  if (!activated) {
    let replay: JobRecord | null;
    try {
      replay = dependencies.getJob(job.id);
    } catch (error) {
      kickAdmissionReconciler(dependencies);
      throw await admissionHeld({
        projectId: project.id,
        shotId: shot.id,
        job,
        message: "The project-keyframe Run activation state could not be read safely.",
        dependencies,
        cause: error,
      });
    }
    if (
      replay
      && exactRowScope(replay, project.id, shot.id)
      && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")
    ) {
      activated = replay;
    } else if (
      replay
      && exactRowScope(replay, project.id, shot.id)
      && replay.status === "succeeded"
    ) {
      const projection = await projectionOrNull(project.id, shot.id, dependencies);
      if (projection?.phase === "completed") return projection;
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "admission-held",
        message: "The project-keyframe Run succeeded, but its adopted Shot projection is inconsistent.",
        status: 503,
        projection: projection ?? await safeKnownProjection(
          project.id,
          shot.id,
          replay,
          dependencies,
        ),
        runId: job.id,
      });
    } else if (
      replay
      && exactRowScope(replay, project.id, shot.id)
      && (replay.status === "failed" || replay.status === "stopped")
    ) {
      const reason = replay.lastError ?? (
        replay.status === "stopped"
          ? "The project-keyframe Run stopped during admission replay."
          : "The project-keyframe Run failed during admission replay."
      );
      try {
        await releaseExactShotOwner(project.id, shot.id, replay, reason, dependencies);
      } catch (error) {
        kickAdmissionReconciler(dependencies);
        throw await admissionHeld({
          projectId: project.id,
          shotId: shot.id,
          job: replay,
          message: `${reason} Exact Shot ownership is still held for reconciliation.`,
          dependencies,
          cause: error,
        });
      }
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "source-conflict",
        message: reason,
        status: 409,
        projection: await safeKnownProjection(
          project.id,
          shot.id,
          replay,
          dependencies,
        ),
        runId: job.id,
      });
    } else if (
      replay
      && exactRowScope(replay, project.id, shot.id)
      && replay.status === "admitting"
      && replay.stopRequested
    ) {
      const reason = "The project-keyframe Workflow Package Run was stopped before activation.";
      try {
        await releaseExactShotOwner(project.id, shot.id, job, reason, dependencies);
      } catch (error) {
        kickAdmissionReconciler(dependencies);
        throw await admissionHeld({
          projectId: project.id,
          shotId: shot.id,
          job,
          message: `${reason} Exact Shot ownership is still held for reconciliation.`,
          dependencies,
          cause: error,
        });
      }
      const settlement = await settleAdmissionAfterRelease({
        projectId: project.id,
        shotId: shot.id,
        job,
        identity,
        next: "stopped",
        reason,
        dependencies,
      });
      if (settlement.kind === "completed") return settlement.projection;
      if (settlement.kind === "held") {
        throw await admissionHeld({
          projectId: project.id,
          shotId: shot.id,
          job: settlement.job && exactRowScope(settlement.job, project.id, shot.id)
            ? settlement.job
            : job,
          message: `${reason} The durable stop transition could not be verified.`,
          dependencies,
          cause: settlement.cause,
        });
      }
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "source-conflict",
        message: reason,
        status: 409,
        projection: await safeKnownProjection(
          project.id,
          shot.id,
          settlement.job,
          dependencies,
        ),
        runId: job.id,
      });
    }
  }

  if (!activated) {
    const reason = "The project-keyframe Workflow Package Run could not activate its initialized receipt.";
    try {
      await releaseExactShotOwner(project.id, shot.id, job, reason, dependencies);
    } catch (error) {
      kickAdmissionReconciler(dependencies);
      throw await admissionHeld({
        projectId: project.id,
        shotId: shot.id,
        job,
        message: `${reason} Exact Shot ownership is still held for reconciliation.`,
        dependencies,
        cause: error ?? activationCause,
      });
    }
    const settlement = await settleAdmissionAfterRelease({
      projectId: project.id,
      shotId: shot.id,
      job,
      identity,
      next: "failed",
      reason,
      dependencies,
    });
    if (settlement.kind === "completed") return settlement.projection;
    if (settlement.kind === "held") {
      throw await admissionHeld({
        projectId: project.id,
        shotId: shot.id,
        job: settlement.job && exactRowScope(settlement.job, project.id, shot.id)
          ? settlement.job
          : job,
        message: `${reason} The durable failure transition could not be verified.`,
        dependencies,
        cause: settlement.cause ?? activationCause,
      });
    }
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "source-conflict",
      message: reason,
      status: 409,
      projection: await safeKnownProjection(
        project.id,
        shot.id,
        settlement.job,
        dependencies,
      ),
      runId: job.id,
      cause: activationCause,
    });
  }

  try {
    dependencies.ensureWorker();
  } catch {
    // Durable queued ownership is authoritative after activation.
  }
  const projection = await projectionOrNull(project.id, shot.id, dependencies);
  if (!projection) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "admission-held",
      message: "The queued project-keyframe Run exists, but its Shot projection is unavailable.",
      status: 503,
      runId: job.id,
    });
  }
  return projection;
}

export { ProjectKeyframeWorkflowPackageSourceError };
