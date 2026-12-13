import { NextResponse, type NextRequest } from "next/server";
import { DIRECTION_REQUIRED_MESSAGE } from "@/lib/projects/directions";
import { brainChat } from "@/lib/brain/client";
import { startRoomPass } from "@/lib/brain/room-pass";
import { generateStoryboardBoard } from "@/lib/projects/storyboard-generate-server";
import { STORYBOARD_GENERATE_CONCEPT_MAX_CHARS } from "@/lib/projects/storyboard-board-types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/*
 * Bounds on what a producer may ask for in one press.
 *
 * The ceiling is not arbitrary: a board holds 240 panels, and the owner's own
 * film is 108 across 15 scenes. These allow that comfortably while stopping a
 * typo from asking the brain for a thousand.
 */
const MAX_SCENES = 24;
/* Owned by the board types so the editors count against the number this refuses past. */
const MAX_CONCEPT_CHARS = STORYBOARD_GENERATE_CONCEPT_MAX_CHARS;
const MAX_PANELS_PER_SCENE = 12;

/**
 * POST — write the board's panels from a concept.
 *
 * The step the wizard was missing: pick a visual direction, then have the board
 * populated with beats, camera moves and holds, ready to sketch.
 *
 * CPU-ONLY. It talks to the local brain on :8090 and writes planning records.
 * It queues no ComfyUI prompt, claims no GPU slot, takes no lock and writes no
 * receipt — sketching those panels is a separate, explicit act.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    concept?: unknown;
    sceneCount?: unknown;
    panelsPerScene?: unknown;
    append?: unknown;
  } | null;

  const concept = typeof body?.concept === "string" ? body.concept.trim() : "";
  if (!concept) return NextResponse.json({ error: "Describe the piece first." }, { status: 400 });
  /*
   * 6,000 SINCE 2026-09-02, from 2,000. The owner's standard is a pasted
   * treatment or manifest the Director reads whole; the first real one,
   * "Held in the Light", condensed to nine movements, was 3,634 characters and
   * the old cap refused it. The brain's outline prompt carries the concept
   * verbatim; the local model takes it. A field is capped so it stays a
   * concept, not a novel.
   */
  if (concept.length > MAX_CONCEPT_CHARS) {
    return NextResponse.json(
      { error: `The concept is ${concept.length} characters; the limit is ${MAX_CONCEPT_CHARS}. Shorten it and write the board again.` },
      { status: 400 },
    );
  }

  const sceneCount = clamp(body?.sceneCount, 1, MAX_SCENES, 3);
  const panelsPerScene = clamp(body?.panelsPerScene, 1, MAX_PANELS_PER_SCENE, 3);

  /* The outline and the panels are two passes on the record: the first call is the outline, every later one a scene. */
  const pass = startRoomPass({ pass: "panels", projectId }, { brain: brainChat });
  let calls = 0;
  const result = await generateStoryboardBoard(
    { projectId, concept, sceneCount, panelsPerScene, append: body?.append === true },
    { chat: (messages, options) => pass.chat(messages, options, calls++ === 0 ? null : calls - 1) },
  );
  pass.finish({
    status: result.outcome === "generated" ? (result.notes.length > 0 ? "thin" : "ok") : "failed",
    summary: result.outcome === "generated" ? `${result.panels.length} panels across ${sceneCount} scenes` : result.outcome,
    result: result.outcome === "generated" ? { panels: result.panels.length, scenes: sceneCount, notes: result.notes } : { outcome: result.outcome },
    dropped: result.outcome === "generated" ? result.notes.map((note) => ({ what: "a note", reason: note })) : [],
  });

  switch (result.outcome) {
    case "no-project":
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    case "no-board":
      return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
    case "no-direction":
      return NextResponse.json({ error: DIRECTION_REQUIRED_MESSAGE }, { status: 409 });
    case "board-not-empty":
      /*
       * Refused rather than appended: generating onto a populated board would
       * silently double the producer's work, and leave them unable to tell which
       * panels they wrote themselves.
       */
      return NextResponse.json({
        error:
          `This board already has ${result.panelCount} panel(s). Generating would add to them `
          + "rather than replace them, so it is refused. Generate onto an empty board.",
      }, { status: 409 });
    case "brain-unreachable":
      return NextResponse.json({
        error: `The local brain could not be reached: ${result.message}`,
      }, { status: 502 });
    case "nothing-usable":
      return NextResponse.json({ error: result.message }, { status: 502 });
    case "generated":
      return NextResponse.json({
        panels: result.panels,
        notes: result.notes,
      }, { status: 201 });
  }
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}
