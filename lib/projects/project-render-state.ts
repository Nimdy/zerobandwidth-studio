import "server-only";

import type { JobRecord } from "@/lib/projects/gpu-job-store";
import type { Project } from "@/lib/projects/types";
import { activeRenderJobPhase } from "@/lib/projects/render-job-lifecycle";
import { statusForWorkflowPackageJob } from "@/lib/projects/workflow-package-job-status";
import { readActiveRenderJobsForProjectReadOnly } from "@/lib/projects/workflow-package-job-read-store";

/** Display-only overlay. Raw project reads remain the source/adoption authority.
 * Only the exact active owner can project a lifecycle status; terminal media,
 * errors, timestamps and the Run cursor are never reconstructed here.
 */
export function projectWithLiveRenderState(project: Project, jobs: readonly JobRecord[]): Project {
  let changed = false;
  const shots = project.shots.map((shot) => {
    if (!shot.promptId || (shot.status !== "queued" && shot.status !== "rendering")) return shot;
    const job = jobs.find((entry) => entry.jobClass === "gpu" && entry.projectId === project.id
      && entry.shotId === shot.id && entry.id === shot.promptId && entry.stage === shot.stage);
    if (!job) return shot;
    const phase = job.kind === "workflow-package"
      ? statusForWorkflowPackageJob(job).phase
      : activeRenderJobPhase(job);
    if ((phase !== "queued" && phase !== "rendering") || phase === shot.status) return shot;
    changed = true;
    return { ...shot, status: phase };
  });
  return changed ? { ...project, shots } : project;
}

/** The job ledger answered with a reason it cannot be projected (a missing schema column); the reason is written for the operator. */
export class ProjectRenderStateUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = "ProjectRenderStateUnavailableError"; }
}

export function readProjectRenderState(project: Project): Project {
  const projection = readActiveRenderJobsForProjectReadOnly(project.id);
  if (projection.error) throw new ProjectRenderStateUnavailableError(projection.error);
  return projectWithLiveRenderState(project, projection.jobs);
}
