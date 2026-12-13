import { NextResponse, type NextRequest } from "next/server";
import {
  ShotExtendTakeError,
  admitShotExtendTake,
  projectShotExtendTakes,
} from "@/lib/projects/shot-extend-take-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * GET — what making this Shot's take longer offers here: the lengths its clip can be carried on by (each with the
 * context read beside it and a rough time), the Shot's own words, and its longer takes so far. A pure projection; only
 * the worker settles a Run. Off the DGX Spark it says why and reads no clip.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const projection = await projectShotExtendTakes({ projectId, shotId });
  if (!projection) return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  return NextResponse.json(projection);
}

/**
 * POST — carry the Shot's current clip on past its last frame: `{ extendSeconds, instruction, seed }`, the seconds one
 * of the lengths GET offers, the words bound exactly as sent, the seed said before the press. One Shot-scoped Run on
 * the clip's exact bytes; the result is a longer take beside the Shot until it is used. Refused by name off the Spark.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, shotId } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "A JSON body is required." }, { status: 400 });
    const projection = await admitShotExtendTake({
      projectId,
      shotId,
      extendSeconds: body.extendSeconds,
      instruction: body.instruction,
      seed: body.seed,
    });
    return NextResponse.json(projection, { status: 202 });
  } catch (error) {
    if (error instanceof ShotExtendTakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Longer take admission failed", error);
    return NextResponse.json({ error: "Failed to start the longer take." }, { status: 500 });
  }
}
