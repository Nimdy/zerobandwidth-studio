import { NextResponse, type NextRequest } from "next/server.js";
import { admitFilmOutfitPreview, FilmPlaceOutfitError } from "@/lib/projects/planning/film-place-outfits-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * One preview still of an outfit at one place of the film, on the GPU through the guarded worker: the place's picture and
 * the person's reference as a still of theirs there binds them, with the outfit's words. Body: { characterId, placeId,
 * text }. Receipted; it lands on the outfit card, never on a shot. Answers the card with the preview queued.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  try {
    return NextResponse.json(await admitFilmOutfitPreview(projectId, await request.json().catch(() => null)), { status: 202 });
  } catch (error) {
    if (error instanceof FilmPlaceOutfitError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("An outfit preview admission failed", error);
    return NextResponse.json({ error: "The preview could not be started." }, { status: 500 });
  }
}
