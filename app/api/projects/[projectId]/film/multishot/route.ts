import { NextResponse, type NextRequest } from "next/server";
import {
  FilmMultishotTakeError,
  admitFilmMultishotTake,
  projectFilmMultishot,
  splitFilmMultishotTake,
  stopFilmMultishotTake,
  useFilmMultishotPiece,
} from "@/lib/projects/film-multishot-take-server";
import { cancelEnhance } from "@/lib/projects/enhance-jobs";
import { logActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET ?shot=<id> — shooting this Shot with the next shots of its scene as ONE take (DGX Spark only): each group of 2-4
 * consecutive shots it can be part of, with its plan (each still and the frame it lands on, each shot's piece, the
 * take's length, the proposed paragraph) or why not, and every multi-shot take it is part of so far, with each shot's
 * piece. A pure projection; only the worker settles a Run. Off the DGX Spark it says why and reads no take.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const shotId = request.nextUrl.searchParams.get("shot");
  if (!shotId) return NextResponse.json({ error: "shot is required." }, { status: 400 });
  const projection = await projectFilmMultishot({ projectId, shotId });
  if (!projection) return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  return NextResponse.json(projection, { headers: { "cache-control": "no-store" } });
}

/**
 * POST — one of:
 *   { action: "shoot", shotIds, paragraph, seed }  draw these 2-4 consecutive shots of one scene as one take: the
 *        paragraph bound exactly as sent (the card shows it, built from the shots' own words, and the artist edits it),
 *        the seed said before the press. One Run scoped to the first shot; when it finishes, the take is cut into one
 *        candidate take per shot. Nothing is put in the cut.
 *   { action: "use", shotId, candidateId }  use one shot's piece as that shot's take; the take it replaces moves into
 *        past takes, and the cut changes only through the editor's reviewed "Newer take".
 *   { action: "cut", shotId, candidateId }  cut a finished take into its pieces again (after a failed cut or a restart).
 *   { action: "stop", shotId, candidateId }  ask a queued or running take to stop.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "A JSON body is required." }, { status: 400 });
    if (body.action === "shoot") {
      const projection = await admitFilmMultishotTake({ projectId, shotIds: body.shotIds, paragraph: body.paragraph, seed: body.seed });
      return NextResponse.json(projection, { status: 202 });
    }
    const shotId = typeof body.shotId === "string" ? body.shotId : null;
    const candidateId = typeof body.candidateId === "string" ? body.candidateId : null;
    if (!shotId || !candidateId) return NextResponse.json({ error: "shotId and candidateId are required." }, { status: 400 });
    if (body.action === "use") {
      const projection = await useFilmMultishotPiece({ projectId, shotId, candidateId });
      cancelEnhance(shotId); // a running enhance targeted the displaced clip
      await logActivity(projectId, "render", "Used a piece of a multi-shot take as the shot's take", "info", shotId);
      return NextResponse.json(projection);
    }
    if (body.action === "cut") {
      await splitFilmMultishotTake({ candidateId, projectId });
      const projection = await projectFilmMultishot({ projectId, shotId });
      if (!projection) return NextResponse.json({ error: "Shot not found." }, { status: 404 });
      return NextResponse.json(projection);
    }
    if (body.action === "stop") {
      return NextResponse.json(await stopFilmMultishotTake({ projectId, shotId, candidateId }));
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    if (error instanceof FilmMultishotTakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("A multi-shot take request failed", error);
    return NextResponse.json({ error: "The multi-shot take could not be changed." }, { status: 500 });
  }
}
