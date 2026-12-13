import { NextResponse, type NextRequest } from "next/server";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { resumeTrainingRun } from "@/lib/training/training-job-server";
import { trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

/**
 * POST: the Resume button on a stopped or failed run. Queues a new attempt on
 * the SAME run folder, frozen dataset and recipe; the trainer resumes from the
 * newest checkpoint there. This is the one way to train in a folder that is
 * not empty, and it is only ever asked for.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const { runId } = await params;
  try {
    const resumed = resumeTrainingRun(runId);
    ensureGpuJobWorker();
    return NextResponse.json({ run: resumed.run, jobId: resumed.job.id }, { status: 202 });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
