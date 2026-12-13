import { NextResponse, type NextRequest } from "next/server.js";
import { FilmPlaceOutfitError, suggestFilmPlaceOutfit } from "@/lib/projects/planning/film-place-outfits-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * The Director's outfit for one cast person at one place of the film, from the CPU brain: one line of garments head to
 * toe and a short reason, from the place's season, setting, light and the film's look. Body: { characterId, placeId,
 * avoid? } (avoid: the outfit on screen, for "Another suggestion"). Nothing is written or drawn.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  try {
    return NextResponse.json(await suggestFilmPlaceOutfit(projectId, await request.json().catch(() => null)));
  } catch (error) {
    if (error instanceof FilmPlaceOutfitError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("A place outfit suggestion failed", error);
    return NextResponse.json({ error: "The suggestion failed." }, { status: 502 });
  }
}
