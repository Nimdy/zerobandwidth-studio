import { NextResponse } from "next/server";
import { listActiveGpuJobs } from "@/lib/projects/gpu-job-store";

export const dynamic = "force-dynamic";

/**
 * GET — which of this project's shots have GPU work in flight, per the LEDGER.
 *
 * The workspace used to poll only the shots it already believed were rendering,
 * which it learned from the response to its own click. A shot queued by anything
 * else -- a second tab, a batch, a direct API call -- therefore stayed invisible
 * until a full page reload, and a producer who queued several keyframes saw
 * idle-looking cards and reasonably concluded the queue was broken.
 *
 * One cheap request answers it for the whole board: the job ledger already knows
 * `admitting | queued | claimed | running`, which is exactly the set a card needs
 * to show a waiting state.
 *
 * Deliberately NOT the queue POSITION. Nothing projects an ordinal yet, and a
 * number the app cannot compute is worse than an honest "waiting".
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  const shots = listActiveGpuJobs()
    .filter((job) => job.projectId === projectId && job.shotId)
    .map((job) => ({
      shotId: job.shotId as string,
      stage: job.stage ?? null,
      status: job.status,
      runId: job.id,
    }));
  return NextResponse.json({ shots });
}
