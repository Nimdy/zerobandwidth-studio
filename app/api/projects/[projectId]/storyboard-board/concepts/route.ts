import { NextResponse, type NextRequest } from "next/server";
import { brainChat } from "@/lib/brain/client";
import { StoryboardBoardConflictError, getProject, setStoryboardConcepts } from "@/lib/projects/store";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { WORLD_ROOM_ANSWER_TOKENS, designWorldConcepts, readAtSentence } from "@/lib/projects/world-concepts";
import { storyboardConceptIsWorld } from "@/lib/projects/storyboard-board-types";
import { TREATMENT_CARD_MAX_WORDS_CHARS, treatmentCardContext } from "@/lib/projects/treatment-card";
import { startRoomPass } from "@/lib/brain/room-pass";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * WORLD CONCEPTS: the Director designs three worlds from the artist's
 * words, for this piece, on the local brain -- creative thinking, in the four
 * blocks the image lane composes -- and writes them onto the board as the
 * current set, replacing the last. Planning records only: no job, no
 * receipt, nothing queued, and never a style-library entry. Drawing one is a
 * separate, explicit act on the concept lane.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { words?: unknown } | null;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  /*
   * THE TREATMENT, WHOLE, WHEN NO WORDS ARE GIVEN (#130 step 1). The three
   * worlds used to be designed from a thousand characters typed at the style
   * stage; a pasted treatment carries the visual language the look should be
   * read from, so an empty ask designs from it, cut at a sentence at the
   * writers' cap, with the treatment card in front of the designer when the
   * board has one. How much was read is recorded on each world.
   */
  const typed = typeof body?.words === "string" ? body.words.trim() : "";
  const { words, read } = readAtSentence(typed || (project.treatment ?? "").trim(), TREATMENT_CARD_MAX_WORDS_CHARS);
  if (!words) return NextResponse.json({ error: "Describe the world you want, in your own words, or give me the treatment." }, { status: 400 });
  const card = project.storyboardBoard?.treatmentCard ? treatmentCardContext(project.storyboardBoard.treatmentCard, "outline") : undefined;
  const pass = startRoomPass({ pass: "worlds", projectId }, { brain: brainChat });
  const concepts = await designWorldConcepts({
    words,
    piece: {
      name: project.name,
      songTitle: project.songTitle,
      genre: project.genre,
      mood: project.mood,
      brief: project.brief ?? "",
      castPolicy: project.castPolicy,
      targetSeconds: projectTargetDurationSeconds(project),
    },
    card,
    chat: (messages, role) => pass.chat(messages, { json: true, temperature: role === "critic" ? 0.6 : 0.85, maxTokens: WORLD_ROOM_ANSWER_TOKENS[role], timeoutMs: 600_000 }),
  });
  if (concepts.length === 0) {
    pass.finish({ status: "thin", summary: "no world: every angle came back thin or the same", result: { read, fromTreatment: typed.length === 0 }, dropped: [{ what: "three angles", reason: "thin (under 25 words of design, no tags or no style) or all one world" }] });
    return NextResponse.json({ error: "The Director could not design that just now. Say it another way." }, { status: 502 });
  }
  pass.finish({
    status: concepts.length === 3 ? "ok" : "thin",
    summary: `${concepts.length} of 3 worlds: ${concepts.map((c) => c.title).join(", ")}`,
    result: { worlds: concepts.map((c) => ({ title: c.title, angle: c.angle })), fromTreatment: typed.length === 0, withCard: Boolean(card), read },
    dropped: concepts.length < 3 ? [{ what: `${3 - concepts.length} angle(s)`, reason: "thin, or the same world as another angle" }] : [],
    thinking: concepts.map((c) => `${c.title}: ${c.thinking}`).join(" | "),
  });
  try {
    const board = await setStoryboardConcepts(projectId, concepts.map((concept) => ({ ...concept, words, sourceRead: read })));
    if (!board) return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
    /* The WORLDS only: a casting proof (#130) shares the list and belongs on its card. */
    return NextResponse.json({ board, concepts: (board.concepts ?? []).filter(storyboardConceptIsWorld) });
  } catch (error) {
    if (error instanceof StoryboardBoardConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
