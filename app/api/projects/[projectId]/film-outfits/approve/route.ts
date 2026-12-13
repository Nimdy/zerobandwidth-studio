import { NextResponse, type NextRequest } from "next/server.js";
import { approveFilmPlaceOutfit, FilmPlaceOutfitError } from "@/lib/projects/planning/film-place-outfits-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Approve an outfit for one cast person at one place of the film. Body: { characterId, placeId, text } saves the garments
 * as a Look on the person's Canvas named for the place, with the outfit's preview as its picture when one was drawn;
 * { characterId, placeId, lookId } uses a Look already there. Either way the place's outfit then names that Look.
 * No GPU; stills already accepted keep their words.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  try {
    return NextResponse.json(await approveFilmPlaceOutfit(projectId, await request.json().catch(() => null)));
  } catch (error) {
    if (error instanceof FilmPlaceOutfitError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("An outfit approval failed", error);
    return NextResponse.json({ error: "The outfit could not be approved." }, { status: 500 });
  }
}
