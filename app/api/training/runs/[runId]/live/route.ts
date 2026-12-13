import { NextResponse, type NextRequest } from "next/server";
import { parseLiveQuery, readTrainingLive } from "@/lib/training/training-live-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

/**
 * GET ?series=&events=&memory=&nvsmi=&samples=&log=&full=1: one Training
 * Run as it happens (Training Studio B14): its attempts, the loss series,
 * events, memory, nvidia-smi and previews the supervisor appended, the
 * checkpoints, the queue around it, the log's tail, what it is doing now and
 * why, and the estimate with its arithmetic. The cursors are byte offsets the
 * last answer handed back. A read: it never ingests, settles or writes; an
 * unchanged ETag is answered 304.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { runId } = await params;
  const { cursors, full } = parseLiveQuery(new URL(request.url).searchParams);
  const answer = await readTrainingLive(runId, { cursors, full, nowMs: Date.now(), ifNoneMatch: request.headers.get("if-none-match") });
  if (!answer) return NextResponse.json({ error: "No such training run.", code: "training-run-missing" }, { status: 404 });
  const headers = { "cache-control": "no-cache", etag: answer.view.etag };
  if (answer.notModified) return new NextResponse(null, { status: 304, headers });
  return NextResponse.json(answer.view, { headers });
}
