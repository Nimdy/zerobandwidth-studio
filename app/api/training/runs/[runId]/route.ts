import { NextResponse, type NextRequest } from "next/server";
import { readTrainingRunView } from "@/lib/training/training-job-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

/** GET: one Training Run: its frozen dataset and recipe, its record, every attempt, and the live one's progress. A read. */
export async function GET(_request: NextRequest, { params }: Context) {
  const { runId } = await params;
  const view = readTrainingRunView(runId);
  if (!view) return NextResponse.json({ error: "No such training run.", code: "training-run-missing" }, { status: 404 });
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
}
