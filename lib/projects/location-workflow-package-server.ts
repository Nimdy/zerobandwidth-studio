import "server-only";

import {
  compileWorkflowPackage,
  type WorkflowPackageBinding,
} from "@/lib/comfy/workflow-package-server";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  latestWorkflowPackageJobForResource,
  stopWorkflowPackageJobAdmission,
  type JobRecord,
  type JobStatus,
} from "@/lib/projects/gpu-job-store";
import {
  claimLocationEstablishingRender,
  failLocationEstablishingRender,
  getLocation,
  locationEstablishingSourceSnapshot,
} from "@/lib/projects/location-store";
import {
  createLocationEstablishingWorkflowPackagePayload,
  projectLocationEstablishingWorkflowPackagePayload,
  type LocationEstablishingWorkflowPackageIntent,
} from "@/lib/projects/location-workflow-package-contract";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import type { Location } from "@/lib/projects/types";
import { randomSeed } from "@/lib/utils";
import {
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest,
  assertWorkflowPackageJobResourceIdentity,
} from "@/lib/projects/workflow-package-job-contract";

export type LocationEstablishingWorkflowPackagePhase =
  | "idle"
  | "admitting"
  | "queued"
  | "rendering"
  | "finalizing"
  | "completed"
  | "failed"
  | "held";

export interface LocationEstablishingWorkflowPackageRunProjection {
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

export interface LocationEstablishingWorkflowPackageProjection {
  readonly phase: LocationEstablishingWorkflowPackagePhase;
  readonly location: Location;
  readonly run: LocationEstablishingWorkflowPackageRunProjection | null;
  readonly runId: string | null;
  readonly error: string | null;
}

export class LocationEstablishingWorkflowPackageAdmissionError extends Error {
  readonly status: number;
  readonly code:
    | "not-found"
    | "active-run"
    | "source-conflict"
    | "admission-held"
    | "package-unavailable"
    | "internal";
  readonly projection: LocationEstablishingWorkflowPackageProjection | null;

  constructor(input: {
    code: LocationEstablishingWorkflowPackageAdmissionError["code"];
    message: string;
    status: number;
    projection?: LocationEstablishingWorkflowPackageProjection | null;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "LocationEstablishingWorkflowPackageAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
  }
}

export interface LocationEstablishingWorkflowPackageProjectionDependencies {
  getLocation: typeof getLocation;
  activeJob: typeof activeWorkflowPackageJobForResource;
  latestJob: typeof latestWorkflowPackageJobForResource;
  /** One Run by id: the image's own Run when an earlier render was made current. */
  getRun: typeof getJob;
}

export interface LocationEstablishingWorkflowPackageAdmissionDependencies
  extends LocationEstablishingWorkflowPackageProjectionDependencies {
  compile: typeof compileWorkflowPackage;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  claimLocation: typeof claimLocationEstablishingRender;
  failLocation: typeof failLocationEstablishingRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  ensureWorker(): void;
  randomSeed(): number;
}

const PROJECTION_DEPENDENCIES: LocationEstablishingWorkflowPackageProjectionDependencies = {
  getLocation,
  activeJob: activeWorkflowPackageJobForResource,
  latestJob: latestWorkflowPackageJobForResource,
  getRun: getJob,
};

const ADMISSION_DEPENDENCIES: LocationEstablishingWorkflowPackageAdmissionDependencies = {
  ...PROJECTION_DEPENDENCIES,
  compile: compileWorkflowPackage,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  claimLocation: claimLocationEstablishingRender,
  failLocation: failLocationEstablishingRender,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
  getJob,
  ensureWorker: ensureGpuJobWorker,
  randomSeed,
};

function jobIdentity(job: JobRecord): {
  id: string;
  resourceType: string;
  resourceId: string;
} {
  if (job.resourceType !== "location" || !job.resourceId) {
    throw new Error("The Workflow Package Run has no exact location identity.");
  }
  return {
    id: job.id,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  };
}

function runProjection(job: JobRecord): {
  run: LocationEstablishingWorkflowPackageRunProjection;
  payloadError: string | null;
} {
  let packageId: string | null = null;
  let revisionId: string | null = null;
  let recipeId: string | null = null;
  let recipeVersion: string | null = null;
  let bindings: readonly WorkflowPackageBinding[] = [];
  let payloadError: string | null = null;
  try {
    const payload = projectLocationEstablishingWorkflowPackagePayload(job.payload);
    assertWorkflowPackageJobResourceIdentity(payload, job);
    packageId = payload.package.artifactId;
    revisionId = payload.package.expectedRevisionId;
    recipeId = payload.recipe.id;
    recipeVersion = payload.recipe.version;
    bindings = payload.bindings.map((binding) => ({ ...binding }));
  } catch (error) {
    payloadError = error instanceof Error
      ? error.message
      : "The durable location establishing Workflow Package payload is invalid.";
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

/*
 * AN EARLIER RENDER MADE THE IMAGE AGAIN (2026-09-29, `chooseLocationRender`).
 * Then the image's own Run is the evidence to show, not the newest one, or the
 * newest succeeded Run reads as "not bound to the current image" and a
 * deliberate choice is shown as a hold. Only when the newest Run SUCCEEDED:
 * after a failed re-render the image also comes from an earlier Run, and that
 * failure must stay on screen.
 */
function chosenEarlierRender(
  location: Location,
  latest: JobRecord | null,
  getRun: (id: string) => JobRecord | null,
): JobRecord | null {
  if (location.promptId !== null || !location.imageRunId || !latest) return null;
  if (latest.status !== "succeeded" || latest.id === location.imageRunId) return null;
  const chosen = getRun(location.imageRunId);
  return chosen
    && chosen.status === "succeeded"
    && chosen.resourceType === "location"
    && chosen.resourceId === location.id
    ? chosen
    : null;
}

function relevantTerminalJob(location: Location, latest: JobRecord | null): JobRecord | null {
  if (!latest) return null;
  return (
    location.promptId === latest.id
    || location.lastRenderRunId === latest.id
    || location.imageRunId === latest.id
  ) ? latest : null;
}

function phaseFor(
  location: Location,
  job: JobRecord | null,
  payloadError: string | null,
): { phase: LocationEstablishingWorkflowPackagePhase; error: string | null } {
  if (payloadError) return { phase: "held", error: payloadError };
  if (!job) {
    if (location.promptId) {
      return {
        phase: "held",
        error: "This location cites render ownership without a matching durable Workflow Package Run.",
      };
    }
    return { phase: location.image ? "completed" : "idle", error: location.renderError };
  }
  if (job.status === "admitting") return { phase: "admitting", error: null };
  const hold = job.result.workflowPackageHold;
  if (
    (job.status === "queued" || job.status === "claimed" || job.status === "running")
    && hold !== null
    && typeof hold === "object"
    && !Array.isArray(hold)
    && typeof (hold as Record<string, unknown>).reason === "string"
  ) {
    return {
      phase: "held",
      error: (hold as Record<string, unknown>).reason as string,
    };
  }
  if (job.status === "queued") {
    return location.promptId === job.id
      ? { phase: "queued", error: null }
      : { phase: "held", error: "The queued Run no longer owns this location." };
  }
  if (job.status === "claimed" || job.status === "running") {
    if (location.promptId === job.id) {
      return { phase: "rendering", error: null };
    }
    if (
      location.promptId === null
      && location.lastRenderRunId === job.id
      && (location.imageRunId === job.id || location.renderError !== null)
    ) {
      return { phase: "finalizing", error: null };
    }
    return { phase: "held", error: "The active Run no longer owns this location." };
  }
  if (job.status === "succeeded") {
    return location.promptId === null && location.imageRunId === job.id
      ? { phase: "completed", error: null }
      : {
          phase: "held",
          error: "The completed Run is not bound to the location's current establishing image.",
        };
  }
  if (location.promptId === null && location.lastRenderRunId === job.id) {
    return {
      phase: "failed",
      error: location.renderError ?? job.lastError ?? (
        job.status === "stopped"
          ? "Location establishing render stopped."
          : "Location establishing render failed."
      ),
    };
  }
  return {
    phase: "held",
    error: "The terminal Run did not release its exact location ownership.",
  };
}

/** Read-only location + durable Run projection. It never starts or advances work. */
export async function projectLocationEstablishingWorkflowPackage(
  locationId: string,
  dependencyOverrides: Partial<LocationEstablishingWorkflowPackageProjectionDependencies> = {},
): Promise<LocationEstablishingWorkflowPackageProjection | null> {
  const dependencies = { ...PROJECTION_DEPENDENCIES, ...dependencyOverrides };
  const location = await dependencies.getLocation(locationId);
  if (!location) return null;
  const active = dependencies.activeJob("location", locationId);
  const latest = active ? null : dependencies.latestJob("location", locationId);
  const job = active ?? chosenEarlierRender(location, latest, dependencies.getRun) ?? relevantTerminalJob(location, latest);
  const projected = job ? runProjection(job) : null;
  const state = phaseFor(location, job, projected?.payloadError ?? null);
  return {
    phase: state.phase,
    location,
    run: projected?.run ?? null,
    runId: projected?.run.id ?? null,
    error: state.error,
  };
}

async function projectionOrNull(
  locationId: string,
  dependencies: LocationEstablishingWorkflowPackageAdmissionDependencies,
): Promise<LocationEstablishingWorkflowPackageProjection | null> {
  return projectLocationEstablishingWorkflowPackage(locationId, dependencies);
}

function admissionFailureReason(outcome: string): string {
  switch (outcome) {
    case "missing":
      return "The location was deleted while its Workflow Package Run was being admitted.";
    case "diverged":
      return "The location changed while its Workflow Package Run was being admitted.";
    case "busy":
      return "Another Run already owns this location.";
    default:
      return `The location Workflow Package claim failed (${outcome}).`;
  }
}

export interface AdmitLocationEstablishingWorkflowPackageInput {
  readonly locationId: string;
  readonly intent: LocationEstablishingWorkflowPackageIntent;
}

/**
 * Prepare immutable evidence, reserve the durable Run, claim the location by
 * source CAS, then activate it for the guarded Workflow Package worker.
 */
export async function admitLocationEstablishingWorkflowPackage(
  input: AdmitLocationEstablishingWorkflowPackageInput,
  dependencyOverrides: Partial<LocationEstablishingWorkflowPackageAdmissionDependencies> = {},
): Promise<LocationEstablishingWorkflowPackageProjection> {
  const dependencies = { ...ADMISSION_DEPENDENCIES, ...dependencyOverrides };
  const location = await dependencies.getLocation(input.locationId);
  if (!location) {
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "not-found",
      message: "Location not found.",
      status: 404,
    });
  }

  const active = dependencies.activeJob("location", location.id);
  if (active) {
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "active-run",
      message: "A location establishing Run is already active.",
      status: 409,
      projection: await projectionOrNull(location.id, dependencies),
    });
  }

  const source = locationEstablishingSourceSnapshot(location);
  let payload;
  try {
    payload = createLocationEstablishingWorkflowPackagePayload({
      source,
      intent: input.intent,
      generatedSeed: input.intent.seed ?? dependencies.randomSeed(),
    });
  } catch (error) {
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "source-conflict",
      message: error instanceof Error ? error.message : "The location establishing source is invalid.",
      status: 409,
      cause: error,
    });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({
      // The payload's own package: Z-Image, or klein base on the DGX Spark (2026-09-28).
      artifactId: payload.package.artifactId,
      expectedRevisionId: payload.package.expectedRevisionId,
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
      payload,
      compilation,
    );
  } catch (error) {
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "package-unavailable",
      message: `The pinned location establishing Workflow Package is unavailable: ${
        error instanceof Error ? error.message : "unknown catalog error"
      }`,
      status: 503,
      cause: error,
    });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      resourceType: "location",
      resourceId: location.id,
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
      throw new LocationEstablishingWorkflowPackageAdmissionError({
        code: "active-run",
        message: error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Library maintenance is active; no location Run was created."
          : "A location establishing Run is already active.",
        status: 409,
        projection: await projectionOrNull(location.id, dependencies),
        cause: error,
      });
    }
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "internal",
      message: "The location establishing Workflow Package Run could not be initialized.",
      status: 500,
      cause: error,
    });
  }

  const identity = jobIdentity(job);
  let claim;
  try {
    claim = await dependencies.claimLocation(
      location.id,
      job.id,
      payload.resource.sourceSha256,
    );
  } catch (error) {
    try {
      dependencies.ensureWorker();
    } catch {
      // The admitting Run remains the durable recovery cursor.
    }
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "admission-held",
      message: "The location Run is durably prepared, but location ownership could not be verified yet.",
      status: 503,
      projection: await projectionOrNull(location.id, dependencies),
      cause: error,
    });
  }

  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = admissionFailureReason(claim.outcome);
    dependencies.failAdmission(identity, reason);
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: claim.outcome === "missing" ? "not-found" : "source-conflict",
      message: reason,
      status: claim.outcome === "missing" ? 404 : 409,
      projection: await projectionOrNull(location.id, dependencies),
    });
  }

  let activated = dependencies.activate(identity);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    if (
      replay?.kind === "workflow-package"
      && replay.resourceType === identity.resourceType
      && replay.resourceId === identity.resourceId
      && (
        replay.status === "queued"
        || replay.status === "claimed"
        || replay.status === "running"
      )
    ) {
      activated = replay;
    } else if (
      replay?.kind === "workflow-package"
      && replay.status === "admitting"
      && replay.stopRequested
      && replay.resourceType === identity.resourceType
      && replay.resourceId === identity.resourceId
    ) {
      const reason = "The location Workflow Package Run was stopped before activation.";
      try {
        await dependencies.failLocation(location.id, job.id, reason);
      } catch (error) {
        throw new LocationEstablishingWorkflowPackageAdmissionError({
          code: "admission-held",
          message: `${reason} Exact location ownership is still held for reconciliation.`,
          status: 503,
          projection: await projectionOrNull(location.id, dependencies),
          cause: error,
        });
      }
      dependencies.stopAdmission(identity);
      throw new LocationEstablishingWorkflowPackageAdmissionError({
        code: "source-conflict",
        message: reason,
        status: 409,
        projection: await projectionOrNull(location.id, dependencies),
      });
    }
  }
  if (!activated) {
    const reason = "The location Workflow Package Run could not activate its initialized receipt.";
    try {
      await dependencies.failLocation(location.id, job.id, reason);
    } catch (error) {
      throw new LocationEstablishingWorkflowPackageAdmissionError({
        code: "admission-held",
        message: `${reason} Exact location ownership is still held for reconciliation.`,
        status: 503,
        projection: await projectionOrNull(location.id, dependencies),
        cause: error,
      });
    }
    dependencies.failAdmission(identity, reason);
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "source-conflict",
      message: reason,
      status: 409,
      projection: await projectionOrNull(location.id, dependencies),
    });
  }

  try {
    dependencies.ensureWorker();
  } catch {
    // Durable queue ownership is authoritative after activation.
  }
  const projection = await projectionOrNull(location.id, dependencies);
  if (!projection) {
    throw new LocationEstablishingWorkflowPackageAdmissionError({
      code: "admission-held",
      message: "The queued location Run exists, but its location projection is unavailable.",
      status: 503,
    });
  }
  return projection;
}
