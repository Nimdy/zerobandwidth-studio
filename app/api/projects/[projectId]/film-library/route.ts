import { NextResponse, type NextRequest } from "next/server";
import { getProjectReadOnly } from "@/lib/projects/store";
import { FILM_LIBRARY_LIMITS } from "@/lib/projects/planning/film-library";
import { readFilmLibrarySelection } from "@/lib/projects/planning/film-library-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET — THE FILM'S LIBRARY. A read: nothing is written, nothing is rendered.
 *
 * The existing library places/worlds and characters this film uses: what the
 * adopted story bound by `libraryId` (source "adopted") and what the artist
 * picked (`Project.filmLibrary`, source "picked"; written through the project
 * PATCH), resolved against the library now by `filmLibrarySelection`. Each place
 * carries the colours code MEASURED from its picture (`palette`: nearest named
 * colours `{name, hex, share, measuredHex}`, largest share first, empty when it
 * has no readable picture; `paletteMeasurement` names the rule and the image
 * hash it was measured from). The answer has the shape `FilmLibraryView`
 * (lib/api-client.ts). A pick whose record is gone is listed under
 * `missing`; an adopted story whose designs cannot be read is reported in
 * `adoptedError` while the picks are still listed. The film's swaps and
 * removals (`filmLibrary.overrides`) are applied: a replacement is listed in the
 * place of what it replaces (`replaces`), a removed record is not listed, and
 * `changed` names each change so the screen can say it and undo it.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const headers = { "cache-control": "no-store" };
  const project = await getProjectReadOnly(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404, headers });
  try {
    const { selection, adoptedError } = await readFilmLibrarySelection(project);
    return NextResponse.json({ picks: selection.picks, locations: selection.locations, characters: selection.characters, missing: selection.missing,
      changed: selection.changed, adoptedError, limits: FILM_LIBRARY_LIMITS }, { headers });
  } catch (error) {
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading the film's library failed", error);
    return NextResponse.json({ error: "The film's library could not be read." }, { status: 503, headers });
  }
}
