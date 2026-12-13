import { NextResponse, type NextRequest } from "next/server";
import { LocationAngleError, pickLocationAngle } from "@/lib/projects/location-angles-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * PUT `{ runId, sha256, picked }`: the artist picks (true) or un-picks (false)
 * one drawing of this location. Picks are never blocked by the GPU. The pick is
 * recorded on the drawing at once, while anything
 * renders, because no render reads it; Keep's own checks apply (this
 * location's drawing, finished, the picture shown, made from what the location
 * is now). The location's coverage follows it only when the GPU is free, in
 * the library's source-mutation fence: now when it is, else at the next read
 * or pick that finds it free. 200 with `{ outcome, runId, picked, inCoverage,
 * waitingForGpu, reading }`. Queues nothing and writes no receipt.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await request.json().catch(() => undefined);
  try {
    return NextResponse.json(await pickLocationAngle(id, body), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof LocationAngleError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
