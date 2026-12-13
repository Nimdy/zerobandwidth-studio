import { NextResponse, type NextRequest } from "next/server";
import { stopTrainingRun } from "@/lib/training/training-job-server";
import { trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

/**
 * POST { mode: "checkpoint" | "now" }: stop the live attempt at its next
 * checkpoint (the default: the work is kept, and Resume trains on from it) or
 * now (the steps since the last checkpoint are lost). A queued attempt stops
 * at once.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { runId } = await params;
  const body = await request.json().catch(() => ({})) as { mode?: unknown };
  const mode = body?.mode === "now" ? "now" : body?.mode === undefined || body?.mode === "checkpoint" ? "checkpoint" : null;
  if (!mode) return NextResponse.json({ error: "mode is checkpoint or now.", code: "invalid-request" }, { status: 400 });
  try {
    const stopped = stopTrainingRun(runId, mode);
    return NextResponse.json({ run: stopped.run, jobId: stopped.job?.id ?? null, mode });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
