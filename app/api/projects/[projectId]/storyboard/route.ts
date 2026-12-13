import { NextResponse, type NextRequest } from "next/server";
import { bridgeStoryboardShots, parseStoryboard, storyboardImportTooLongLine } from "@/lib/projects/storyboard";
import { listCharacters } from "@/lib/projects/character-store";
import { CAST_POLICY_LIMIT, projectCastPolicy } from "@/lib/projects/cast-policy";
import { StoryboardBoardConflictError, getProject } from "@/lib/projects/store";
import { importStoryboardPanels } from "@/lib/projects/storyboard-import-server";
import { logActivity } from "@/lib/projects/activity";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Paste a producer storyboard as timed blocks or a table. Preview parses the
 * supplied words; import writes Panels, leaving approval and Build to the board.
 *
 * Body: { text: string, preview?: boolean, replace?: boolean }
 *   preview=true → parse only, with no saved Panels or Shots.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    text?: string;
    preview?: boolean;
    replace?: boolean;
  } | null;

  const text = body?.text?.trim();
  if (!text) {
    return NextResponse.json(
      { error: "Paste a storyboard to import panels." },
      { status: 400 },
    );
  }

  const project = await getProject(projectId);
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }

  /*
   * The library is read HERE and handed to the pure parser, so a shot that names
   * somebody can cast them instead of arriving blank for a producer to bind by
   * hand, 24 times over.
   */
  const parsed = parseStoryboard(text, { characters: await listCharacters() });

  /*
   * THE TRIM WAS A LIE, AND IT IS GONE (2026-08-30).
   *
   * This clamped `shot.castMemberIds` to the piece's cast limit and told the
   * producer: "1 shot(s) name more than one character. Only the first was cast;
   * the rest stay in the prompt text." Nothing about that was true of what gets
   * written. `importStoryboardPanels` calls `addStoryboardPanel` with beat,
   * sketchPrompt, sceneNumber and holdSeconds only -- a PANEL has no cast field
   * at all -- so the trim changed nothing that was stored. Both names stayed in
   * the prose, and at build time the planner casts BOTH from that prose, raises
   * `panel-casts-more-than-the-policy-allows`, and preflight refuses the ENTIRE
   * board. The producer was told the problem was handled and then sketched a
   * whole board that could not be built.
   *
   * It is left over from when this route called `createShotsFromStoryboard`,
   * which the same commit that introduced panels deleted.
   *
   * What replaces it says what is actually true, at the moment it is one edit
   * away: a panel's cast is decided at BUILD time from its own words, so a block
   * naming more people than the piece allows will refuse the build unless the
   * words or the policy change. Same rule the board's own planner applies, so
   * the import and the board cannot disagree.
   */
  const castLimit = CAST_POLICY_LIMIT[projectCastPolicy(project)];
  const overCast = parsed.shots.filter((shot) => shot.castMemberIds.length > castLimit).length;
  if (overCast > 0) {
    parsed.warnings.push(
      castLimit === 0
        ? `${overCast} block(s) name a character, and this piece holds no people. A panel's cast `
          + "is read from its own words when you build, so those names will be cast and the build "
          + "will be refused. Take the names out, or change who is in this piece."
        : `${overCast} block(s) name more than ${castLimit === 1 ? "one character" : `${castLimit} characters`}, `
          + `and this piece allows ${castLimit === 1 ? "one per shot" : `${castLimit} per shot`}. A panel's `
          + "cast is read from its own words when you build, so the build will be refused until you "
          + "cut a name from those blocks, split them, or change the piece's cast policy.",
    );
  }
  // One bridge for preview AND build — what you preview is what gets built.
  parsed.shots = bridgeStoryboardShots(parsed.shots, {
    hasAudio: false,
    kind: project.kind,
  });
  if (!parsed.shots.length) {
    return NextResponse.json(
      {
        /*
         * The parser says WHY, because it is the only thing that knows which
         * shapes it tried. This used to name only the heading form, which was
         * the whole advice available before the table reader existed.
         */
        error: parsed.warnings[0]
          ?? "No shots found. Use headings like '## 0:00-0:25 - Intro', or a table with a time column and a visual-action column.",
      },
      { status: 422 },
    );
  }

  if (body?.preview) {
    return NextResponse.json({ parsed });
  }

  /*
   * A PASTED STORYBOARD BECOMES PANELS, NOT SHOTS.
   *
   * This used to call `createShotsFromStoryboard` and write straight into the
   * shot list, skipping every gate the board processor enforces -- approval,
   * the locked look, per-panel `shotSize`, the framing warnings, and clip text
   * with character names stripped. Now it fills the board and stops; the
   * producer sketches, approves, and builds through the one processor.
   */
  let result;
  try {
    result = await importStoryboardPanels({
      projectId,
      shots: parsed.shots,
      replace: body?.replace === true,
    });
  } catch (error) {
    if (error instanceof StoryboardBoardConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }

  if (result.outcome === "no-project") {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  if (result.outcome === "board-not-empty") {
    return NextResponse.json(
      {
        error: result.panelCount === 0
          ? "None of those blocks had anything to draw."
          : `This board already holds ${result.panelCount} panel(s). Replace them, or clear the board first.`,
        panelCount: result.panelCount,
      },
      { status: 409 },
    );
  }
  if (result.outcome === "too-long") {
    /* Nothing was written or replaced; the preview names the same rows. */
    return NextResponse.json(
      {
        error: `${result.tooLong.length} block field(s) are longer than a panel holds, so nothing was imported. `
          + `${result.tooLong.slice(0, 3).map(storyboardImportTooLongLine).join(" ")}`
          + `${result.tooLong.length > 3 ? ` +${result.tooLong.length - 3} more.` : ""} `
          + "Shorten those rows in the document, or split a long block in two, and import again.",
        tooLong: result.tooLong,
      },
      { status: 422 },
    );
  }
  if (result.outcome === "too-many-panels") {
    return NextResponse.json(
      { error: `That storyboard is ${result.panelCount} blocks; a board holds at most 240.` },
      { status: 422 },
    );
  }

  await logActivity(
    projectId,
    "scene",
    `Imported ${result.panelCount} storyboard panels`,
    "good",
  );
  return NextResponse.json({
    board: result.board,
    count: result.panelCount,
    warnings: [...parsed.warnings, ...result.notes],
    parsed,
  });
}
