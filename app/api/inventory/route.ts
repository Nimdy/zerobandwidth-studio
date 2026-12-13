import { NextResponse } from "next/server";
import { storyboardApprovalState } from "@/lib/projects/board-approval";

import { characterBaselineReadiness } from "@/lib/projects/character-source";
import { listCharacters } from "@/lib/projects/character-store";
import { listItems } from "@/lib/projects/item-store";
import { listLocations } from "@/lib/projects/location-store";
import { listProjects } from "@/lib/projects/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * WHAT WE HAVE, answered by READINESS rather than by existence.
 *
 * Stage one of pre-production, and the distinction is the whole value: a
 * producer starting a piece does not need to know that four characters exist,
 * they need to know which ones can be CAST. A character without a confirmed
 * headshot Source Artifact is not a smaller version of a ready one -- it is a
 * shot that will be refused at admission, discovered after the board is built.
 *
 * The libraries each have their own list endpoint; this is the one read that
 * joins them, so "what do we have" is not four tabs and a judgement call.
 *
 * PURE READ, no GPU, no brain, no job. It aggregates the same stores and calls
 * the same `characterBaselineReadiness` the shot card and the render queue call,
 * so it cannot disagree with them -- a second readiness rule here would be the
 * copy no scanner sees.
 */
export async function GET() {
  const [characters, items, locations, projects] = await Promise.all([
    listCharacters(),
    listItems(),
    listLocations(),
    listProjects(),
  ]);

  const cast = characters.map((character) => {
    const readiness = characterBaselineReadiness(character);
    /*
     * THE ANCHOR'S RESOLUTION IS NOT REPORTED, and that is a real gap rather
     * than an omission.
     *
     * It matters: an anchor BOUNDS every take made from it and no lane change
     * lifts that ceiling -- measured 2026-08-26, a 0.61 MP anchor against a
     * 0.89 MP one produced a 0.127 identity gap between two characters that
     * collapsed to 0.020 once both were re-shot at 1.98 MP.
     *
     * But `CharacterSourceArtifact` stores `byteLength` and no dimensions, so
     * answering it here would mean opening every bound image on every call to
     * an endpoint whose whole value is being an instant read. `byteLength` is
     * not a proxy -- PNG compression varies by orders of magnitude with
     * content, and a flat studio backdrop compresses far smaller than a
     * detailed one at the same pixel count.
     *
     * The character page already measures and warns at bind time through
     * `judgeCharacterSourceDimensions`, which is where the producer can act on
     * it. If this ever needs to be here, the fix is to record width and height
     * on the artifact when it is bound, not to read files from a list route.
     */
    return {
      id: character.id,
      name: character.name,
      /* The one field that decides whether this character can be cast at all. */
      castable: readiness.ready,
      identityConfirmed: readiness.identityConfirmed,
      missingViews: readiness.missing,
      hasSourceArtifact: Boolean(character.sourceArtifact),
    };
  });

  const boards = projects
    .filter((project) => project.storyboardBoard)
    .map((project) => {
      const board = project.storyboardBoard!;
      return {
        projectId: project.id,
        projectName: project.name,
        title: board.title,
        panels: board.panels.length,
        /* Sketched, not merely written: an unsketched panel proves nothing. */
        sketched: board.panels.filter((panel) => panel.art).length,
        /* By the one validity rule (#175), not the raw timestamp. */
        approved: storyboardApprovalState(project).approved,
        builtShots: project.shots.length,
        sketchMedium: board.sketchMedium ?? null,
        hasStyleContract: Boolean(board.styleContract),
      };
    });

  return NextResponse.json(
    {
      cast,
      /*
       * Items and locations are PROMPT WORDS since #57 -- no Shot binds one by
       * id -- so they are reported as reusable reference art rather than as
       * things a shot can be attached to. Saying otherwise would re-suggest the
       * binding that deletion removed.
       */
      referenceArt: {
        items: items.map((item) => ({ id: item.id, name: item.name, hasImage: Boolean(item.image) })),
        locations: locations.map((location) => ({
          id: location.id,
          name: location.name,
          hasImage: Boolean(location.image),
        })),
      },
      boards,
      summary: {
        castable: cast.filter((entry) => entry.castable).length,
        characters: cast.length,
        boards: boards.length,
        sketchedPanels: boards.reduce((total, board) => total + board.sketched, 0),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
