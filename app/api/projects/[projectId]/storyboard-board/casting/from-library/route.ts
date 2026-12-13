import { NextResponse, type NextRequest } from "next/server";
import { placeLibraryRecordOnStoryboardCasting } from "@/lib/projects/casting-official-server";
import { getProject } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * A LIBRARY RECORD ON THE BOARD: a character or a place the
 * artist already made becomes an official casting card here, with no proof to
 * draw, so a piece remade after its people were built casts them as they are (a
 * character with its reviewed views). Body: { characterId } or { locationId }.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  let body: { characterId?: unknown; locationId?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Name the record: { characterId } or { locationId }." }, { status: 400 });
  }
  const characterId = typeof body.characterId === "string" && body.characterId.trim() ? body.characterId.trim() : undefined;
  const locationId = typeof body.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : undefined;
  if ((characterId ? 1 : 0) + (locationId ? 1 : 0) !== 1) {
    return NextResponse.json({ error: "Name exactly one record: { characterId } or { locationId }." }, { status: 400 });
  }
  const result = await placeLibraryRecordOnStoryboardCasting({ projectId, characterId, locationId });
  if (result.outcome === "no-project") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  if (result.outcome === "no-record") return NextResponse.json({ error: "That record is not in the library." }, { status: 404 });
  if (result.outcome === "already-on-the-board") return NextResponse.json({ error: "That record is on the board already." }, { status: 409 });
  const board = (await getProject(projectId))?.storyboardBoard ?? null;
  return NextResponse.json({ ...result, board });
}
