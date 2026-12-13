import { NextResponse, type NextRequest } from "next/server";
import {
  buildProjectFromStoryboardBoard,
  previewStoryboardBuild,
} from "@/lib/projects/storyboard-build-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET — what building this board WOULD produce. Writes nothing.
 *
 * A separate verb rather than a `preview: true` flag on the POST, for two
 * reasons. A GET is not a mutation export, so the preview costs nothing against
 * the reviewed route-mutation baseline. And it makes the split honest: seeing
 * the plan and committing to it are different acts, and only one of them should
 * ever be reachable by accident.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const result = await previewStoryboardBuild(projectId);
  if (result.outcome === "invalid-film-plan") return NextResponse.json({error:result.message}, {status:409});
  if (result.outcome === "no-project") {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  if (result.outcome === "no-board") {
    return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  }
  //  too: the preview must be able to say which panels already
  // became shots, or it promises panels the POST will skip and the producer
  // reads an enabled Build over a board with nothing left to build.
  return NextResponse.json({
    plan: result.plan,
    approved: result.approved,
    builtPanelIds: result.builtPanelIds,
    approval: result.approval,
    findings: result.findings,
    buildRefusals: result.buildRefusals,
    /* The hashes an approval of THIS preview sends back, so the press binds what the artist read (P0 #5). */
    review: result.review,
  });
}

/**
 * POST — build the project's Shots from the approved board.
 *
 * The request body is EMPTY and is not read. Everything the processor needs is
 * already stored: the panels, their order, their scene numbers, the board's
 * style contract and the approval itself. Accepting settings here would let a
 * caller build something other than what the preview showed, which is the one
 * property that makes the preview worth having.
 *
 * NO SKETCH BECOMES A KEYFRAME. Built Shots carry `keyframe: null`, so the clip
 * lane's existing refusal is what enforces "shown but not allowed to animate" --
 * the rule needs no new machinery, only that this route does not break it.
 *
 * 409 `undrawn` while any panel has no sketch or one still drawing, even under an approval recorded before that rule.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const result = await buildProjectFromStoryboardBoard(projectId);

  switch (result.outcome) {
    case "build-interrupted":
      return NextResponse.json({error:`${result.shots.length} complete Film Shot(s) were built before the source changed. ${result.message}`,shots:result.shots,panelId:result.panelId}, {status:409});
    case "no-project":
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    case "no-board":
      return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
    case "not-approved":
      return NextResponse.json({
        error: result.stale
          ? "What was approved has changed since: the board, its song, or how this version of the app composes "
            + "sketches. Approve the board again before building it into shots."
          : "Approve the board before building it into shots.",
      }, { status: 409 });
    case "blocked":
      /*
       * Named findings rather than a bare refusal (#175): each says what is
       * wrong with the board and how to fix it. A current approval refuses on
       * any BLOCK it did not acknowledge; a legacy one on the structural rules.
       */
      return NextResponse.json({
        error:
          `This board cannot be built yet: ${result.refusals.map((finding) => finding.message).join(" ")}`,
        buildRefusals: result.refusals,
        findings: result.findings,
      }, { status: 409 });
    case "empty-board":
      return NextResponse.json({
        error: "This board has no panels, so there is nothing to build.",
      }, { status: 409 });
    case "undrawn":
      return NextResponse.json({ error: result.message }, { status: 409 });
    case "already-built":
      /*
       * REWRITTEN 2026-08-30. Every clause of the old message was false about
       * the current processor, and its remedy was destructive.
       *
       * It read: "This project already has N shot(s). Building would add a
       * second set rather than replace them, so it is refused. Build into an
       * empty project, or delete the existing shots first."
       *
       *  - The processor has been panel-scoped since `storyboardPanelId`
       *    landed: it adds only the panels it has NOT built, so it cannot add a
       *    second set. `preflight`'s own comment says exactly that.
       *  - N was `plan.shots.length`, the PANEL count, reported as the project's
       *    shot count. A project that also holds hand-made shots -- the case
       *    per-panel idempotence exists to support -- was told a number that was
       *    not its shot count.
       *  - "delete the existing shots first" would destroy rendered keyframes
       *    and clips. On the live project that is a Qwen keyframe and an LTX
       *    take, both expensive, for a build that would have added nothing.
       *
       * The producer reaching this has usually EDITED a panel and expects the
       * edit to reach its shot. It does not: nothing re-syncs a built shot from
       * its panel, so the message says so rather than letting them press Build
       * again and again. That gap is real and is not fixed here.
       */
      return NextResponse.json({
        error:
          `All ${result.panelCount} panel(s) on this board already have shots, so there is `
          + "nothing left to build. Building again adds only panels that have never been "
          + `built -- it never duplicates or replaces a shot (this project holds `
          + `${result.projectShotCount} shot(s) in total). `
          + "If you edited a panel and expected the change to reach its shot, it does not: "
          + "edit the shot itself, or delete just that one shot and build again. Do not "
          + "delete every shot -- that throws away rendered keyframes and clips.",
      }, { status: 409 });
    case "invalid-shot":
      /*
       * A planned Shot the store would refuse. Caught in preflight so nothing
       * is written, and reported with the store validator's OWN message plus
       * the panel to fix -- a build that half-succeeded behind a 500 is the
       * failure this replaced.
       */
      return NextResponse.json({
        error: `Panel ${result.panelId} cannot become a shot: ${result.message}`,
        panelId: result.panelId,
      }, { status: 409 });
    case "cast-unusable":
      /*
       * Caught in preflight with the SAME verifier the write path uses, so
       * nothing is written. Without it the throw lands inside the write loop,
       * after earlier Shots exist and with no try/catch here: a 500, a
       * half-built project, and the failing panel written WITHOUT its cast.
       *
       * Reported with the verifier's own words plus the character to fix,
       * because "could not build" is not something a producer can act on and
       * "Zero has no valid Source Artifact, link or refresh it" is.
       */
      return NextResponse.json({
        error:
          `${result.characterName} is cast on this board but cannot be used yet: `
          + `${result.message}`,
        characterId: result.characterId,
      }, { status: 409 });
    case "cast-policy":
      return NextResponse.json({
        error:
          `A panel casts ${result.requested} character(s), but this project's cast policy is `
          + `"${result.policy}", which allows ${result.limit}. Change the policy first, or `
          + "take a character out of the panel text.",
      }, { status: 409 });
    case "built":
      return NextResponse.json({
        shots: result.shots,
        warnings: result.plan.warnings,
        findings: result.findings,
      }, { status: 201 });
  }
}
