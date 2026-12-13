import "server-only";

/**
 * In-flight enhance-preview ledger. Enhance runs on CPU ffmpeg — it never
 * touches the GPU job queue — so cancellation lives here: one AbortController
 * per shot, single-flight. Stored on globalThis to survive dev HMR reloads.
 */

interface EnhanceJob {
  controller: AbortController;
  fps: number;
  runId: string | null;
  startedAt: number;
}

const g = globalThis as unknown as { __zbEnhanceJobs?: Map<string, EnhanceJob> };
const jobs = (g.__zbEnhanceJobs ??= new Map<string, EnhanceJob>());

/** Claim the shot's enhance slot. Returns null if one is already running. */
export function beginEnhance(
  shotId: string,
  fps: number,
  runId: string | null = null,
): AbortController | null {
  if (jobs.has(shotId)) return null;
  const controller = new AbortController();
  jobs.set(shotId, { controller, fps, runId, startedAt: Date.now() });
  return controller;
}

export function endEnhance(shotId: string, runId: string | null = null): void {
  const current = jobs.get(shotId);
  if (!current) return;
  if (runId !== null && current.runId !== runId) return;
  jobs.delete(shotId);
}

/** Kill a running enhance (aborts the ffmpeg child). True if one was running. */
export function cancelEnhance(shotId: string): boolean {
  const job = jobs.get(shotId);
  if (!job) return false;
  job.controller.abort();
  jobs.delete(shotId);
  return true;
}

export function currentEnhanceJob(
  shotId: string,
): Readonly<Omit<EnhanceJob, "controller">> | null {
  const job = jobs.get(shotId);
  return job
    ? { fps: job.fps, runId: job.runId, startedAt: job.startedAt }
    : null;
}
