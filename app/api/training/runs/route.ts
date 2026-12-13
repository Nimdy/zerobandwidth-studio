import { NextResponse, type NextRequest } from "next/server";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { listTrainingRunViews, startTrainingRun, trainingOffers } from "@/lib/training/training-job-server";
import { trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

/** GET: the Training Runs, newest first, with any live attempt's progress, and the recipes and trainers on offer. A read: it never settles or resumes anything. */
export async function GET() {
  return NextResponse.json({ runs: listTrainingRunViews(), offers: trainingOffers() }, { headers: { "cache-control": "no-store" } });
}

/**
 * POST { action: "start", setId, recipeId, previewPlan?, setAuditSha256? }: the Training tab's
 * Start button. Freezes the set's snapshot, the recipe and the preview plan
 * (the artist's judging words and seeds, drawn by the trainer's own sampler
 * at the save points; refused cell by cell, lib/training/training-preview-plan.ts)
 * into a new Training Run and queues its first attempt for the one GPU worker
 * (202). `action` must say
 * "start": nothing reaches this without the artist pressing it, and nothing in
 * the Cockpit calls it on its own (tests/training-authority.test.mjs).
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json() as unknown;
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return NextResponse.json({ error: "A training request must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  if (body.action !== "start") {
    return NextResponse.json({ error: "Say action: \"start\"; a training run starts only when asked.", code: "invalid-request" }, { status: 400 });
  }
  try {
    const started = await startTrainingRun({
      setId: typeof body.setId === "string" ? body.setId : "",
      recipeId: typeof body.recipeId === "string" ? body.recipeId : "",
      previewPlan: body.previewPlan,
      setAuditSha256: body.setAuditSha256,
    });
    // The GPU loop runs on demand: the enqueue starts it, as every render's does.
    ensureGpuJobWorker();
    return NextResponse.json({ run: started.run, jobId: started.job.id }, { status: 202 });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
