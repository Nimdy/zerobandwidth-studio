import { NextResponse, type NextRequest } from "next/server";
import { createStoryboardCastingOfficial } from "@/lib/projects/casting-official-server";
import { getProject } from "@/lib/projects/store";
import { CharacterReferenceMutationError } from "@/lib/projects/character-store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; cardId: string }> };

/**
 * OFFICIAL, ON THE ARTIST'S WORD: the card's approved proof becomes a
 * canvas character (headshot = the proof, selected and hashed as the source)
 * or a location (establishing view = the proof), and the card is marked with
 * the record's id. Nothing renders; nothing is created without this call.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId, cardId } = await params;
  try {
    const result = await createStoryboardCastingOfficial({ projectId, cardId });
    if (result.outcome === "no-project") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
    if (result.outcome === "no-card") return NextResponse.json({ error: "That card is not on the board." }, { status: 404 });
    if (result.outcome === "no-proof") return NextResponse.json({ error: "Draw a proof first; a record is made from the picture you approved." }, { status: 409 });
    const board = (await getProject(projectId))?.storyboardBoard ?? null;
    return NextResponse.json({ ...result, board });
  } catch (error) {
    if (error instanceof CharacterReferenceMutationError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
