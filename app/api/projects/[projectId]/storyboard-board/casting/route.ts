import { NextResponse, type NextRequest } from "next/server";
import { brainChat } from "@/lib/brain/client";
import { listCharacters } from "@/lib/projects/character-store";
import { listLocations } from "@/lib/projects/location-store";
import { getProject, setStoryboardCasting } from "@/lib/projects/store";
import { CAST_POLICY_LIMIT, projectCastPolicy } from "@/lib/projects/cast-policy";
import { DIRECTION_REQUIRED_MESSAGE } from "@/lib/projects/directions";
import { placeLibraryRecordOnStoryboardCasting } from "@/lib/projects/casting-official-server";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { storyboardBoardStyleContract } from "@/lib/projects/storyboard-board-types";
import { readAtSentence } from "@/lib/projects/world-concepts";
import { TREATMENT_CARD_MAX_WORDS_CHARS, treatmentCardContext } from "@/lib/projects/treatment-card";
import { CASTING_MAX_PLACES, CASTING_ROOM_ANSWER_TOKENS, designCastingConcepts } from "@/lib/projects/casting-concepts";
import { startRoomPass } from "@/lib/brain/room-pass";
import { castingCardGrounding } from "@/lib/projects/casting-design";
import { castingDirectionContext, castingLookLine, writeCastingFitNotes } from "@/lib/projects/casting-design-server";
import { storyboardChosenDirection } from "@/lib/projects/directions";
import { projectBibleBrief, projectBibleSource, projectBibleView } from "@/lib/projects/project-bible";

export const dynamic = "force-dynamic";

/** The Bible's brief the cast is read from, when a direction is chosen: the direction pass's own budget. */
const CASTING_BIBLE_MAX_CHARS = 14_000;

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * THE CASTING ROOM: the Director proposes the people the piece names
 * and the places it needs, under the locked look, and writes them onto the
 * board as cards. A planning write: no job, no receipt, nothing queued, no
 * library entry. Proofs and official records are separate acts on the
 * artist's word.
 *
 * Refused before a look is locked: a card designed outside the look is a
 * card for a different piece.
 *
 * A person or place the answer names that the library already holds is put on
 * the board as that library record's official card, the way the
 * artist would place it by hand, while the cast limit and the place cap have
 * room. The library record is already the artist's; nothing is made.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const board = project.storyboardBoard;
  if (!board) return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  const contract = storyboardBoardStyleContract(board);
  if (!contract) return NextResponse.json({ error: DIRECTION_REQUIRED_MESSAGE }, { status: 409 });
  const source = (project.treatment ?? "").trim() || (project.brief ?? "").trim();
  if (!source) return NextResponse.json({ error: "Give me the treatment first; the cast and the places are read from it." }, { status: 400 });
  const [characters, locations] = await Promise.all([listCharacters(), listLocations()]);
  /*
   * INSIDE THE CHOSEN DIRECTION (#169). When the manifest is read and a
   * direction chosen, the cast is read from the Bible's brief of the WHOLE
   * manifest, not a treatment cut at the writers' cap, and designed inside the
   * direction's world, palette and cast forms. Otherwise, as before: cut at a
   * sentence, with how much was read on the board and the pass.
   */
  const bible = projectBibleView(projectBibleSource(project), project.bible);
  const chosen = storyboardChosenDirection(board);
  const grounded = bible.complete && chosen !== null;
  const cut = readAtSentence(source, TREATMENT_CARD_MAX_WORDS_CHARS);
  const words = grounded ? projectBibleBrief(projectBibleSource(project), project.bible, CASTING_BIBLE_MAX_CHARS) : cut.words;
  const read = grounded ? { readChars: source.length, totalChars: source.length } : cut.read;
  const pass = startRoomPass({ pass: "casting", projectId }, { brain: brainChat });
  const proposal = await designCastingConcepts({
    attempt: pass.attempt,
    ...(grounded ? { direction: castingDirectionContext(board) } : {}),
    words,
    card: board.treatmentCard ? treatmentCardContext(board.treatmentCard, "panels") : "",
    piece: {
      name: project.name,
      songTitle: project.songTitle,
      genre: project.genre,
      mood: project.mood,
      brief: project.brief ?? "",
      castPolicy: project.castPolicy,
      targetSeconds: projectTargetDurationSeconds(project),
    },
    castPolicy: projectCastPolicy(project),
    look: castingLookLine(board),
    existingCharacters: characters.map((character) => character.name).filter(Boolean),
    existingLocations: locations.map((location) => location.name).filter(Boolean),
    chat: (messages, role) => pass.chat(messages, { json: true, temperature: role === "critic" ? 0.6 : 0.8, maxTokens: CASTING_ROOM_ANSWER_TOKENS[role], timeoutMs: 600_000 }),
  });
  if (proposal.people.length === 0 && proposal.places.length === 0 && proposal.library.length === 0) {
    pass.finish({ status: "thin", summary: "nothing cast: both answers were thin", result: { read }, dropped: proposal.dropped, thinking: proposal.thinking });
    return NextResponse.json({ error: "The Director could not cast that just now. Try again." }, { status: 502 });
  }
  pass.finish({
    status: "ok",
    summary: `${proposal.people.length} people, ${proposal.places.length} places`,
    result: { people: proposal.people.map((p) => p.name), places: proposal.places.map((p) => p.name), library: proposal.library.map((hit) => hit.name), castPolicy: projectCastPolicy(project), read, grounded },
    dropped: proposal.dropped,
    thinking: proposal.thinking,
  });
  /* Each card carries what the Bible says about it and the form the direction casts it in. */
  const ground = <T extends { kind: "character" | "place"; name: string }>(card: T) => (grounded ? { ...card, ...castingCardGrounding(card, project.bible, chosen) } : card);
  const written = await setStoryboardCasting(projectId, [...proposal.people, ...proposal.places].map(ground), proposal.thinking, read);
  if (!written) return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  const castLimit = CAST_POLICY_LIMIT[projectCastPolicy(project)];
  const fromLibrary: string[] = [];
  const placedCards: { cardId: string; kind: "character" | "place"; name: string; description: string }[] = [];
  let current = written;
  for (const hit of proposal.library) {
    const key = hit.name.trim().toLowerCase();
    const character = characters.find((entry) => entry.name.trim().toLowerCase() === key);
    const location = locations.find((entry) => entry.name.trim().toLowerCase() === key);
    const record = hit.kind === "character"
      ? (character ? { characterId: character.id } : location ? { locationId: location.id } : null)
      : (location ? { locationId: location.id } : character ? { characterId: character.id } : null);
    if (!record) continue;
    const onBoard = (current.casting ?? []).filter((card) => card.status !== "dropped");
    const room = "characterId" in record
      ? onBoard.filter((card) => card.kind === "character").length < castLimit
      : onBoard.filter((card) => card.kind === "place").length < CASTING_MAX_PLACES;
    if (!room) continue;
    const placed = await placeLibraryRecordOnStoryboardCasting({ projectId, ...record });
    if (placed.outcome !== "added") continue;
    fromLibrary.push(placed.name);
    placedCards.push({ cardId: placed.cardId, kind: placed.kind, name: placed.name, description: ("characterId" in record ? character?.description : location?.description) ?? "" });
    current = (await getProject(projectId))?.storyboardBoard ?? current;
  }
  /* Library first (#169): the Director says whether each record it placed belongs in the chosen world; keeping it is the artist's. */
  if (grounded && placedCards.length > 0) {
    await writeCastingFitNotes(projectId, placedCards);
    current = (await getProject(projectId))?.storyboardBoard ?? current;
  }
  return NextResponse.json({ board: current, people: proposal.people.length, places: proposal.places.length, fromLibrary });
}
