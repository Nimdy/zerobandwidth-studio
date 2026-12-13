import { NextResponse, type NextRequest } from "next/server";
import {
  ShotRetakeTakeError,
  admitShotRetakeTake,
  projectShotRetakeTakes,
} from "@/lib/projects/shot-retake-take-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * GET — what retaking a stretch of this Shot's take offers here: the take's clip as read (frames, size, rate; the
 * stretches it admits are the client-safe `shotRetakeStartOptions` / `shotRetakeEndOptions` on those facts), why it
 * cannot be retaken if it cannot, the rough time, the Shot's own words, and its retakes so far. A pure projection; only
 * the worker settles a Run. Off the DGX Spark it says why and reads no clip.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const projection = await projectShotRetakeTakes({ projectId, shotId });
  if (!projection) return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  return NextResponse.json(projection);
}

/**
 * POST — redraw one stretch of the Shot's current clip, pictures only (the take's own sound stays):
 * `{ intent: "fix", startSeconds, endSeconds, instruction, seed }` for a stretch strictly inside the take, whose words
 * must be exactly the Shot's own as GET shows them, or `{ intent: "end", startSeconds, instruction, seed }` for a
 * stretch that runs to the take's end, with the artist's words. Both ends on the take's latent grid, at least 2 s, the
 * opening kept; anything else is refused by name, never moved. One Shot-scoped Run on the clip's exact bytes; the
 * result is a retake beside the Shot until it is used. Refused by name off the Spark.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, shotId } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "A JSON body is required." }, { status: 400 });
    const projection = await admitShotRetakeTake({
      projectId,
      shotId,
      intent: body.intent,
      startSeconds: body.startSeconds,
      endSeconds: body.endSeconds,
      instruction: body.instruction,
      seed: body.seed,
    });
    return NextResponse.json(projection, { status: 202 });
  } catch (error) {
    if (error instanceof ShotRetakeTakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Retake admission failed", error);
    return NextResponse.json({ error: "Failed to start the retake." }, { status: 500 });
  }
}
