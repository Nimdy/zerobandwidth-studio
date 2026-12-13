import { NextResponse, type NextRequest } from "next/server.js";
import { getProject, setFilmOutfit } from "@/lib/projects/store";
import { filmOutfitTextRefusal } from "@/lib/projects/film-outfit-words";
import { filmPlaceOutfitCard, FilmPlaceOutfitError } from "@/lib/projects/planning/film-place-outfits-server";
import { acceptedFilmPitch } from "@/lib/projects/planning/film-design-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * One cast person's outfit card for the Still step: each place of the film where the person is a shot's one cast member,
 * with its picture, season and light, the outfit set there, the latest preview and its Run's phase, and the person's
 * Canvas looks. Query: characterId. A read: nothing is written or drawn.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const characterId = new URL(request.url).searchParams.get("characterId");
  if (!characterId) return NextResponse.json({ error: "characterId is required." }, { status: 400 });
  try {
    return NextResponse.json(await filmPlaceOutfitCard(projectId, characterId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof FilmPlaceOutfitError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/**
 * Set or clear what one cast person wears in this film (`Project.filmOutfits`), or at one of its places
 * (`Project.filmPlaceOutfits`). Body: { characterId, text, source, placeId? }, or { characterId, text: null, placeId? } to
 * clear. The text is the garments only, one line, no name: a name in render text is drawn as lettering. A placeId must be
 * a place of the film's chosen look. Nothing renders and no accepted still direction changes; the Director's still step
 * shows the outfit as the last sentence of each still's words before the artist's press.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { characterId?: unknown; text?: unknown; source?: unknown; placeId?: unknown } | null;
  if (!body || typeof body.characterId !== "string" || !body.characterId) {
    return NextResponse.json({ error: "characterId is required." }, { status: 400 });
  }
  if (body.placeId !== undefined && body.placeId !== null && (typeof body.placeId !== "string" || !body.placeId)) {
    return NextResponse.json({ error: "placeId is one place of this film, or absent for the whole film." }, { status: 400 });
  }
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const cast = new Set([...Object.keys(project.castDescriptors ?? {}), ...project.shots.flatMap((shot) => shot.castMemberIds ?? [])]);
  if (!cast.has(body.characterId)) {
    return NextResponse.json({ error: "This person is not cast in this film." }, { status: 409 });
  }
  const placeId = typeof body.placeId === "string" ? body.placeId : null;
  if (placeId && !acceptedFilmPitch(project)?.places.some((place) => place.id === placeId)) {
    return NextResponse.json({ error: "That place is not one of this film's places." }, { status: 409 });
  }
  if (body.text === null) {
    return NextResponse.json({ project: await setFilmOutfit(projectId, body.characterId, null, placeId) });
  }
  if (typeof body.text !== "string") return NextResponse.json({ error: "text is the outfit, or null to clear it." }, { status: 400 });
  const text = body.text.trim();
  const refused = filmOutfitTextRefusal(text, project.castDescriptors?.[body.characterId]?.name);
  if (refused) return NextResponse.json({ error: refused }, { status: 400 });
  const raw = body.source as { kind?: unknown; lookId?: unknown } | null | undefined;
  const source = raw?.kind === "canvas-look" && typeof raw.lookId === "string" && raw.lookId
    ? { kind: "canvas-look" as const, lookId: raw.lookId }
    : { kind: "artist" as const };
  return NextResponse.json({ project: await setFilmOutfit(projectId, body.characterId, { text, source }, placeId) });
}
