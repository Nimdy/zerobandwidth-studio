import { NextResponse, type NextRequest } from "next/server";
import { labLadderErrorBody, requestLabLadderStop } from "@/lib/lab/lab-ladder-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST: stop a running ladder. The cell rendering now is asked to stop too
 * (the worker settles it), no further cell is admitted, and the runner writes
 * `stopped` once that Run has settled. A ladder that is already over is
 * returned as it is.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    return NextResponse.json({ ladder: requestLabLadderStop(id) });
  } catch (error) {
    const refused = labLadderErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
