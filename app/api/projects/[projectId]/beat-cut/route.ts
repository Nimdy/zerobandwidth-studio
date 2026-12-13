import type { NextRequest } from "next/server";
import {
  applyProjectBeatCut,
  beatCutResponse,
  previewProjectBeatCut,
} from "@/lib/projects/beat-cut-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ projectId: string }> };

/**
 * GET — what snapping the cut to the beat would do, changing nothing.
 *
 * `?everyNBeats=4` cuts on bars instead of beats. The grid carries no time
 * signature, so the producer names the divisor rather than this guessing one.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { projectId } = await params;
  const everyNBeats = request.nextUrl.searchParams.get("everyNBeats");
  return beatCutResponse(() => previewProjectBeatCut(projectId, everyNBeats ?? undefined));
}

/**
 * POST — do it. Body: `{ everyNBeats? }` (the GET's query parameter, sent in the body).
 *
 * Re-plans inside the maintenance fence rather than trusting a plan posted from
 * the client: a preview and an apply that could disagree is a producer
 * accepting one cut and getting another.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { everyNBeats?: unknown } | null;
  return beatCutResponse(() => applyProjectBeatCut(projectId, body?.everyNBeats));
}
