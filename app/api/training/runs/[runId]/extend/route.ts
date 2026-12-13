import { NextResponse, type NextRequest } from "next/server";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { extendTrainingRun } from "@/lib/training/training-continuation-server";
import { trainingErrorBody } from "@/lib/training/training-set-server";
export const dynamic = "force-dynamic";
/** Explicit weights+optimizer continuation into a new child Run. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  try {
    let body: unknown; try { body = await request.json(); } catch { return NextResponse.json({ error: "Continuation requires JSON.", code: "invalid-request" }, { status: 400 }); }
    const { runId } = await params; const started = await extendTrainingRun(runId, body); ensureGpuJobWorker();
    return NextResponse.json({ run: started.run, jobId: started.job.id }, { status: 202 });
  } catch (error) { const refusal = trainingErrorBody(error); return NextResponse.json(refusal.body, { status: refusal.status }); }
}
