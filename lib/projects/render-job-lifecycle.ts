import type { JobRecord } from "@/lib/projects/gpu-job-store";

/** Shared active lifecycle only. Terminal media and settlement belong to workers.
 * Workflow Package claims already expose rendering; legacy stage claims wait.
 */
export function activeRenderJobPhase(job: Pick<JobRecord, "kind" | "status">): "queued" | "rendering" | null {
  if (job.kind !== "render-stage" && job.kind !== "render-chain" && job.kind !== "workflow-package") return null;
  if (job.status === "admitting" || job.status === "queued") return "queued";
  if (job.status === "claimed") return job.kind === "workflow-package" ? "rendering" : "queued";
  return job.status === "running" ? "rendering" : null;
}
