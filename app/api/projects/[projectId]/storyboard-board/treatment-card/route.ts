import { NextResponse, type NextRequest } from "next/server";
import { brainChat } from "@/lib/brain/client";
import { getProject, setStoryboardTreatmentCard } from "@/lib/projects/store";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { storyboardBoardStyleContract } from "@/lib/projects/storyboard-board-types";
import { readAtSentence } from "@/lib/projects/world-concepts";
import { TREATMENT_CARD_MAX_WORDS_CHARS, designTreatmentCard } from "@/lib/projects/treatment-card";
import { startRoomPass } from "@/lib/brain/room-pass";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * THE TREATMENT CARD: the Director reads the treatment back as a
 * logline, four key frames, the emotional arc by movement and the palette
 * with roles, on the local brain, and writes it onto the board as the current
 * card, replacing the last. A planning record: no job, no receipt, nothing
 * queued, never a library entry. The board's writers read it afterwards.
 *
 * The words default to the project's treatment, then its brief; a body can
 * name other words. A treatment past the cap is cut at a sentence, never
 * mid-word (the world-concept lesson: a lock that ended "The worl"), and the
 * card and the pass record how much was read: a card read from 6,000
 * of 14,000 characters says so wherever it is shown.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { words?: unknown } | null;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (!project.storyboardBoard) return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  const given = typeof body?.words === "string" ? body.words.trim() : "";
  const source = given || (project.treatment ?? "").trim() || (project.brief ?? "").trim();
  if (!source) {
    return NextResponse.json({ error: "Give me the treatment first; the card is read from it." }, { status: 400 });
  }
  const { words, read } = readAtSentence(source, TREATMENT_CARD_MAX_WORDS_CHARS);
  const contract = storyboardBoardStyleContract(project.storyboardBoard);
  const pass = startRoomPass({ pass: "treatment-card", projectId }, { brain: brainChat });
  const card = await designTreatmentCard({
    attempt: pass.attempt,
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
    look: contract ? [contract.world, contract.filmLook].filter((part) => part.trim().length > 0).join(" ") : "",
    chat: (messages) => pass.chat(messages, { json: true, temperature: 0.8, maxTokens: 1_600, timeoutMs: 600_000 }),
  });
  if (!card) {
    pass.finish({ status: "thin", summary: "no card: both answers were thin", result: { read }, dropped: [{ what: "the card", reason: "fewer than four frames, three beats or three colours, or a bare logline, twice" }] });
    return NextResponse.json({ error: "The Director could not read that into a card just now. Try again." }, { status: 502 });
  }
  pass.finish({
    status: "ok",
    summary: `${card.frames.length} frames, ${card.arc.length} movements, ${card.palette.length} colours`,
    result: { frames: card.frames.length, arc: card.arc.length, palette: card.palette.length, logline: card.logline, read },
    thinking: card.thinking,
  });
  const board = await setStoryboardTreatmentCard(projectId, { ...card, sourceRead: read });
  if (!board) return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  return NextResponse.json({ board, card: board.treatmentCard });
}
