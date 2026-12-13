import { NextResponse, type NextRequest } from "next/server";
import { readTrainingEvaluation } from "@/lib/training/training-evaluation-server";

export const dynamic = "force-dynamic";

/** Existing completed evaluation takes and saved judgments. GET never queues or changes training. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const sha = request.nextUrl.searchParams.get("checkpoint") ?? undefined;
  if (sha !== undefined && !/^[a-f0-9]{64}$/.test(sha)) return NextResponse.json({ error: "checkpoint must be a SHA-256." }, { status: 400 });
  try {
    const evaluation = readTrainingEvaluation(runId, sha);
    return evaluation ? NextResponse.json(evaluation, { headers: { "cache-control": "no-store" } })
      : NextResponse.json({ error: "No such training run." }, { status: 404 });
  } catch (error) {
    if (error instanceof Error && error.message === "This checkpoint does not belong to the selected training run.") return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
