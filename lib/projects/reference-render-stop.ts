import type { JobRecord } from "@/lib/projects/gpu-job-store";

function parityStatus(job: JobRecord): string | null {
  const parity = job.result.templateParity;
  if (!parity || typeof parity !== "object" || Array.isArray(parity)) return null;
  const status = (parity as Record<string, unknown>).status;
  return typeof status === "string" ? status : null;
}

export function isLtxReferenceJob(job: JobRecord): boolean {
  return (
    job.kind === "render-stage"
    && job.stage === "clip"
    && job.payload.lane === "ltx-template-reference"
  );
}

/**
 * `submitting` is persisted immediately before POST. From that point onward a
 * missing response or prompt id is not proof that ComfyUI did not accept it.
 */
export function crossedReferenceSubmissionBoundary(job: JobRecord): boolean {
  if (!isLtxReferenceJob(job)) return false;
  if (job.promptId) return true;
  const status = parityStatus(job);
  return status === "submitting" || status === "submitted";
}

/** Reference submissions bind ComfyUI to the Run id unless an actual id is known. */
export function referenceStopPromptId(job: JobRecord): string | null {
  if (!isLtxReferenceJob(job)) return job.promptId;
  return job.promptId ?? job.id;
}
