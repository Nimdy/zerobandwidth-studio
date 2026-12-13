import "server-only";
import { placeLibraryRecordOnStoryboardCasting } from "@/lib/projects/casting-official-server";
import { createStoryboardBoard, getProject } from "@/lib/projects/store";
import { getCharacter } from "@/lib/projects/character-store";
import { DIRECTOR_PRESENCE_CAST_ROLE } from "@/lib/projects/storyboard-board-types";
import { parsePresenceV1 } from "./director-types";
import type { PlanningProjectionContext, PlanningProjectionWrites } from "./registry";

/**
 * THE DIRECTOR'S CAST ONTO THE REFERENCES ROSTER (owner report 2026-09-25).
 *
 * The roster ("People and places in this piece") reads the board's official
 * casting cards and nothing else. The Director kept its cast in the accepted
 * `design.presence` artifact, and no projection ever carried it across, so a
 * piece whose Presence cast Bandwidth -- 27 planned panels, 27 built shots
 * with her identity frozen -- showed "No one yet." on the page where the
 * artist looks for who is in it.
 *
 * ACCEPTING PRESENCE WRITES THE CAST, NOT BUILDING THE BOARD. References comes
 * before the board is built, so a card written at build would leave the roster
 * empty exactly where the artist is looking; and the build already freezes
 * `castDescriptors`, so a second writer there would be a parallel owner of
 * the same fact. Presence is where the artist decided who is in the piece.
 *
 * ONE OWNER, ONLY ADDING. Each person goes through
 * `placeLibraryRecordOnStoryboardCasting`, the same owner the roster's own
 * "Add a person from the library" uses: under the store's write lock, the
 * library's own name and description verbatim (no form, no wardrobe, no
 * scale is copied from Presence -- no description beats a wrong one), and
 * idempotent, so accepting the accepted version again ("Write onto the board
 * again") writes nothing when the card is there and is the backfill when it
 * is not. A person who later leaves Presence keeps their card; nothing here
 * drops one.
 *
 * AND ONLY ADDING MEANS A SAME-NAMED CARD STANDS (review 2026-09-25). "Design
 * a new one instead" turns the Director's card for a library person into a
 * proposal that keeps the name and gives up the record's id; the owner's
 * "a proposal of the same name gives way" would then have deleted that
 * redesign, candidates and talk and all, on the next Presence accept or on
 * "Write onto the board again", and put the library person back beside a
 * redesign already made official. So this caller passes `sameNameStands`: a
 * card of that name on the board, not dropped, stands, the person is not
 * added (`name-on-the-board`), and the roster says why. The panels still cast
 * whom Presence names; a redesign reaches them when Presence casts it.
 *
 * WHAT THE CARD DOES AND DOES NOT MOVE. The build casts a planned panel from
 * `plan.presence`, and a still takes identity from the shot's frozen
 * `castDescriptors`; neither reads `board.casting`. The board's casting is not
 * in the approval content hash, and no place card is written (a place card
 * would change the still's location options). The quick sketch engine's
 * source does not read the casting either, and the Director's composed panel
 * words never carry a name. But an official card is an official card, exactly
 * as when the artist adds the person from the library by hand:
 *   - on the REFERENCE sketch engine with an anchor, a panel whose own words
 *     name the person (a hand panel, or one the artist edited) is drawn with
 *     that person's source as Image 2, so its drawing reads out of date; and
 *     while the person's identity is not confirmed, that panel cannot be
 *     sketched (a 409 naming them) until it is;
 *   - the board checks read the official cast's names, so a name in a panel
 *     marked as nobody raises P2 and a name in a shared field S1, both BLOCKs,
 *     where before the card at most W22 (a gate on a Director board) read
 *     them: an approved board's next build is refused until the artist takes
 *     the name out or acknowledges it.
 * The redesign, the reference-engine panel and P2 are held by
 * tests/director-presence-roster.test.mjs; S1 reads the same name list.
 *
 * Kept out of `stages/`: it reads and writes THIS project's record, and the
 * stage and prompt modules read nothing but their recorded inputs (NO BLEED 1).
 */

export async function projectPresenceCast({ projectId, artifact }: PlanningProjectionContext): Promise<PlanningProjectionWrites> {
  const parsed = parsePresenceV1(artifact.content);
  if (!parsed.ok) throw new Error(parsed.error);
  const people = parsed.value.people;
  /* Nobody cast: nothing to write, and no board is made for it. */
  if (people.length === 0) return { writes: [] };
  const project = await getProject(projectId);
  if (!project) throw new Error("The project no longer exists.");
  const created = !project.storyboardBoard;
  if (!project.storyboardBoard) {
    const board = await createStoryboardBoard(projectId, project.name);
    if (!board) throw new Error("The board could not be created: the project no longer exists.");
  }
  const missing: string[] = [], added: string[] = [];
  for (const person of people) {
    const placed = await placeLibraryRecordOnStoryboardCasting({ projectId, characterId: person.characterId, role: DIRECTOR_PRESENCE_CAST_ROLE, sameNameStands: true });
    if (placed.outcome === "no-record") missing.push(person.characterId);
    else if (placed.outcome === "no-project") throw new Error("The board disappeared before the cast could be written onto it.");
    /* "added" and "already-on-the-board" are both done; "name-on-the-board" leaves the artist's card standing. */
    else if (placed.outcome === "added") added.push(person.characterId);
  }
  if (missing.length) {
    /* In the artist's words: how many, never their ids (fix round part 2, finding 7). */
    throw new Error(
      `${missing.length === 1 ? "One person this cast names is" : `${missing.length} people this cast names are`} no longer in the character library. `
      + "Choose the look again, or restore the character.",
    );
  }
  /* What it wrote (wave 2 PT5): the people it added, by their library names, and the board when it made one. A failed read-back says so. */
  let names: string[];
  try { names = (await Promise.all(added.map(async (id) => (await getCharacter(id))?.name ?? null))).filter((name): name is string => !!name); }
  catch { return { writes: [...(created ? ["Created the film's board."] : []), ...(added.length ? [`Added ${added.length === 1 ? "one person" : `${added.length} people`} to this film's References as its cast; reading back their names failed.`] : [])] }; }
  const listed = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return { writes: [...(created ? ["Created the film's board."] : []), ...(names.length ? [`Added ${listed} to this film's References as its cast.`] : [])] };
}
