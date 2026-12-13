import "server-only";
import { activeRenderJobPhase } from "@/lib/projects/render-job-lifecycle";

import {
  assertWorkflowPackageJobResourceIdentity,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  PROJECT_KEYFRAME_RESOURCE_TYPE,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  projectProjectKeyframeWorkflowPackageRunIdentity,
  projectProjectKeyframeWorkflowPackageSourceIdentity,
  type ProjectKeyframeWorkflowPackageSourceKind,
} from "@/lib/projects/project-keyframe-workflow-package-union";
import type { JobRecord } from "@/lib/projects/gpu-job-store";
import type { RenderStatus, Shot } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

const LIBRARY_PROJECT_ID = "__library__";
const SHA256 = /^[a-f0-9]{64}$/;
const ACTIVE_JOB_STATUSES = new Set(["admitting", "queued", "claimed", "running"]);
const ACTIVE_SHOT_STATUSES = new Set(["queued", "rendering"]);

interface ValidWorkflowPackageIdentity {
  readonly payload: WorkflowPackageJobPayload;
  readonly projectKeyframe: boolean;
  readonly projectKeyframeKind: ProjectKeyframeWorkflowPackageSourceKind | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  const expectedSet = new Set(expected);
  return keys.length === expected.length && keys.every((key) => expectedSet.has(key));
}

function workflowPackageIdentity(job: JobRecord):
  | { readonly ok: true; readonly value: ValidWorkflowPackageIdentity }
  | { readonly ok: false; readonly error: string } {
  if (job.kind !== "workflow-package") {
    return { ok: false, error: `Run ${job.id} is not a Workflow Package Run.` };
  }

  let payload: WorkflowPackageJobPayload;
  let projectKeyframeKind: ProjectKeyframeWorkflowPackageSourceKind | null = null;
  try {
    payload = parseWorkflowPackageJobPayload(job.payload);
    if (payload.resource.type === PROJECT_KEYFRAME_RESOURCE_TYPE) {
      payload = projectProjectKeyframeWorkflowPackageRunIdentity(job.payload, {
        id: job.id,
        projectId: job.projectId,
        shotId: job.shotId,
        stage: job.stage,
        resourceType: job.resourceType ?? "",
        resourceId: job.resourceId ?? "",
      });
      projectKeyframeKind = projectProjectKeyframeWorkflowPackageSourceIdentity(payload).kind;
    }
    assertWorkflowPackageJobResourceIdentity(payload, job);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error
        ? error.message
        : "The Workflow Package payload or indexed resource identity is malformed.",
    };
  }

  const projectKeyframe = payload.resource.type === PROJECT_KEYFRAME_RESOURCE_TYPE;
  if (projectKeyframe) {
    const source = record(payload.resource.sourceSnapshot);
    if (
      job.projectId === LIBRARY_PROJECT_ID
      || !job.projectId.trim()
      || !job.shotId
      || !job.shotId.trim()
      || job.stage !== "keyframe"
      || job.resourceId !== job.shotId
      || source?.projectId !== job.projectId
      || source?.shotId !== job.shotId
    ) {
      return {
        ok: false,
        error: "The project-keyframe Workflow Package row and source snapshot disagree.",
      };
    }
  } else if (
    job.projectId !== LIBRARY_PROJECT_ID
    || job.shotId !== null
    || job.stage !== null
  ) {
    return {
      ok: false,
      error: "A reusable-library Workflow Package carries unexpected project Shot scope.",
    };
  }

  return {
    ok: true,
    value: { payload, projectKeyframe, projectKeyframeKind },
  };
}

function heldReason(job: JobRecord): string | null {
  const hold = job.result.workflowPackageHold;
  if (hold === undefined || hold === null) return null;
  const value = record(hold);
  if (value && typeof value.reason === "string" && value.reason.trim()) {
    return value.reason;
  }
  return "Durable Workflow Package hold evidence is malformed.";
}

function durableOutput(
  job: JobRecord,
  payload: WorkflowPackageJobPayload,
): RenderStatus["output"] {
  const output = record(job.result.workflowPackageOutput);
  const ref = record(output?.ref);
  if (
    !output
    || !exactKeys(output, [
      "contractVersion",
      "role",
      "mediaKind",
      "cardinality",
      "ref",
      "sha256",
      "byteLength",
    ])
    || output.contractVersion !== 1
    || output.role !== payload.output.role
    || output.mediaKind !== payload.output.mediaKind
    || output.cardinality !== payload.output.cardinality
    || typeof output.sha256 !== "string"
    || !SHA256.test(output.sha256)
    || !Number.isSafeInteger(output.byteLength)
    || (output.byteLength as number) < 0
    || !ref
    || !exactKeys(ref, ["filename", "subfolder", "type"])
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || ref.type !== "output"
    || badRef(ref)
  ) return null;

  return {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: "output",
  };
}

/**
 * Validate an optional project/Shot query against the package's durable scope.
 * Reusable-library packages are valid only for unscoped raw reads. Accepting
 * Shot hints for them could project a stale/forged library output into Shot
 * client state even though the durable worker never gave it that ownership.
 */
export function workflowPackageStatusScopeError(
  job: JobRecord,
  projectId: string | null,
  shotId: string | null,
): string | null {
  const identity = workflowPackageIdentity(job);
  if (!identity.ok) return identity.error;
  if (!identity.value.projectKeyframe) {
    return projectId === null && shotId === null
      ? null
      : "This reusable-library Workflow Package Run does not own a project Shot.";
  }
  if (projectId === null && shotId === null) return null;
  if (projectId !== job.projectId || shotId !== job.shotId) {
    return "This Workflow Package Run does not own the requested project Shot.";
  }
  return null;
}

/**
 * Exact package-to-Shot ownership proof shared by stop and lost-poller paths.
 * A matching Run id alone is insufficient: indexed project, Shot, stage,
 * resource, source snapshot, active ledger state, and active Shot state agree.
 */
export function isActiveProjectKeyframeWorkflowPackageOwner(
  job: JobRecord,
  projectId: string,
  shotId: string,
  promptId: string,
  shotStatus: Shot["status"],
  shotStage: Shot["stage"],
): boolean {
  const identity = workflowPackageIdentity(job);
  return identity.ok
    && identity.value.projectKeyframe
    && job.id === promptId
    && job.projectId === projectId
    && job.shotId === shotId
    && job.resourceId === shotId
    && ACTIVE_JOB_STATUSES.has(job.status)
    && ACTIVE_SHOT_STATUSES.has(shotStatus)
    && shotStage === "keyframe";
}

/**
 * Read-only Workflow Package RenderStatus. The durable worker is the only
 * authority allowed to observe ComfyUI terminal state, adopt bytes, or mutate
 * a resource; browser polling can only project the ledger facts already sealed.
 */
export function statusForWorkflowPackageJob(job: JobRecord): RenderStatus {
  const identity = workflowPackageIdentity(job);
  if (!identity.ok) {
    return {
      phase: "unknown",
      output: null,
      error: `Workflow Package ledger evidence is malformed: ${identity.error}`,
      queuePosition: -1,
    };
  }

  const provenance = {
    kind: "workflow-package" as const,
    runId: job.id,
    resourceType: identity.value.payload.resource.type,
  };

  const hold = heldReason(job);
  if (hold !== null) {
    return { phase: "unknown", output: null, error: hold, queuePosition: -1, provenance };
  }

  const activePhase = activeRenderJobPhase(job);
  if (activePhase) {
    return { phase: activePhase, output: null, error: null, queuePosition: activePhase === "queued" ? -1 : 0, provenance };
  }
  if (job.status === "succeeded") {
    const output = durableOutput(job, identity.value.payload);
    return output
      ? {
          /*
           * `completed` FOR EVERY KIND since 2026-08-25. The conditioned lane
           * used to report `candidate-ready`, because its run settled as
           * evidence and left the Shot without a keyframe until a human
           * completed a review-and-adopt ceremony. It now adopts directly
           * (`project-keyframe-conditioned-output-settlement-server.ts`), so the
           * Shot HAS its keyframe when the run succeeds and any other phase
           * would be a lie the panel then acts on -- `applyRenderStatus` returns
           * the Shot unchanged for `candidate-ready`, and the card auto-opened a
           * review workbench on it.
           *
           * This is the second of the two behavioural forks on this kind; the
           * other is the adapter's `adopt`. They must move together or the lane
           * is half-migrated.
           */
          phase: "completed",
          output,
          error: null,
          queuePosition: 0,
          provenance,
        }
      : {
          phase: "unknown",
          output: null,
          error: "Succeeded Workflow Package Run has malformed durable output evidence.",
          queuePosition: -1,
          provenance,
        };
  }
  return {
    phase: "failed",
    output: null,
    error: job.status === "stopped"
      ? "Render stopped."
      : job.lastError ?? "Render failed.",
    queuePosition: -1,
    provenance,
  };
}
