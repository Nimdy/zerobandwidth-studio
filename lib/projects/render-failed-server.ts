import "server-only";
import { logActivity } from "@/lib/projects/activity";
import { getJob, requestStopJob } from "@/lib/projects/gpu-job-store";
import { isLtxReferenceJob } from "@/lib/projects/reference-render-stop";
import { commitOwnedRenderPatch, getProject } from "@/lib/projects/store";
import type { Shot } from "@/lib/projects/types";
import type { JobRecord } from "@/lib/projects/gpu-job-store";
import {
  isActiveProjectKeyframeWorkflowPackageOwner,
} from "@/lib/projects/workflow-package-job-status";

export interface LostRenderReport {
  outcome: "applied" | "missing" | "stale" | "stop-requested";
  shot: Shot | null;
  applied: boolean;
  stopRequested: boolean;
  responseStatus: 200 | 202 | 404;
}

function isActiveOwner(
  projectId: string,
  shotId: string,
  promptId: string,
  shot: Shot,
  job: JobRecord,
): boolean {
  return (
    shot.promptId === promptId
    && (shot.status === "queued" || shot.status === "rendering")
    && job.id === promptId
    && job.projectId === projectId
    && job.shotId === shotId
  );
}

/**
 * Settle a browser's lost-render callback without letting an arbitrary Run id
 * stop another shot. Any existing durable job must match the route's project,
 * shot, and exact active prompt owner before this service requests a stop.
 */
export async function reportLostRender(
  projectId: string,
  shotId: string,
  promptId: string,
): Promise<LostRenderReport> {
  const project = await getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (!shot) {
    return {
      outcome: "missing",
      shot: null,
      applied: false,
      stopRequested: false,
      responseStatus: 404,
    };
  }

  const job = getJob(promptId);
  if (
    job
    && (
      !isActiveOwner(projectId, shotId, promptId, shot, job)
      || (
        job.kind === "workflow-package"
        && !isActiveProjectKeyframeWorkflowPackageOwner(
          job,
          projectId,
          shotId,
          promptId,
          shot.status,
          shot.stage,
        )
      )
    )
  ) {
    return {
      outcome: "stale",
      shot,
      applied: false,
      stopRequested: false,
      responseStatus: 202,
    };
  }

  if (job && (isLtxReferenceJob(job) || job.kind === "workflow-package")) {
    // A missing browser poll cannot turn an accepted/ambiguous reference Run
    // or package Run into a terminal failure. Persist stop intent and let the
    // durable worker's evidence path decide whether it is safe to release.
    requestStopJob(job.id);
    await logActivity(
      projectId,
      "render",
      `Render tracker lost; safe stop requested · ${shot.label}`,
      "warn",
    );
    return {
      outcome: "stop-requested",
      shot,
      applied: false,
      stopRequested: true,
      responseStatus: 202,
    };
  }

  const commit = await commitOwnedRenderPatch(
    projectId,
    shotId,
    promptId,
    {
      status: "failed",
      stage: "failed",
      error: "Lost track of this render. ComfyUI may have restarted. Re-generate to try again.",
      promptId: null,
    },
  );
  if (commit.outcome === "missing") {
    return {
      outcome: "missing",
      shot: null,
      applied: false,
      stopRequested: false,
      responseStatus: 404,
    };
  }
  if (commit.outcome !== "applied") {
    return {
      outcome: "stale",
      shot: commit.shot,
      applied: false,
      stopRequested: false,
      responseStatus: 200,
    };
  }
  if (job?.kind === "render-stage" || job?.kind === "render-chain") {
    // The pre-commit ownership check above bound this exact durable Run to the
    // active shot before the atomic terminal transition released promptId.
    requestStopJob(job.id);
  }
  await logActivity(projectId, "render", `Render lost · ${commit.shot!.label}`, "error");
  return {
    outcome: "applied",
    shot: commit.shot,
    applied: true,
    stopRequested: job?.kind === "render-stage" || job?.kind === "render-chain",
    responseStatus: 200,
  };
}
