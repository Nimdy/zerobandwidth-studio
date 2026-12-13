import { NextResponse, type NextRequest } from "next/server";
import { storyboardStaleSketchPanelIds } from "@/lib/projects/storyboard-panel-workflow-package-server";
import { staleFromSketchStillShotIds } from "@/lib/projects/project-keyframe-sketch-workflow-package-contract";
import {
  createStoryboardBoard,
  getStoryboardBoard,
  setStoryboardBoardApproval,
  StoryboardBoardApprovalBlockedError,
  StoryboardBoardConflictError,
  setStoryboardSceneCast,
  setStoryboardSceneSetting,
  setStoryboardSheet,
  StoryboardSketchEngineHardwareError,
  updateStoryboardBoardStyleCandidates,
  updateStoryboardBoardStyleContract,
  updateStoryboardBoardTitle,
} from "@/lib/projects/store";
import {
  pickStoryboardSheetEdit,
  validateStoryboardBoardStyleContract,
  validateStoryboardBoardTitle,
  validateStoryboardSheet,
} from "@/lib/projects/storyboard-board-contracts";
import {
  parseStoryboardStyleCandidates,
  parseStoryboardStyleContract,
} from "@/lib/projects/storyboard-style-contract";
import { getProject } from "@/lib/projects/store";
import {
} from "@/lib/projects/storyboard-panel-contract";
import {
  STORYBOARD_SKETCH_FIDELITIES,
  isStoryboardSketchEngine,
  isStoryboardSketchMedium,
  isStoryboardSketchFigures,
  storyboardSketchEnginesOn,
} from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { parseStoryboardApprovalAcknowledgements } from "@/lib/projects/board-lint";
import { storyboardHandEditedPanelIds } from "@/lib/projects/planning/compose-panel";
import { listCharacters } from "@/lib/projects/character-store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

const SHA256 = /^[a-f0-9]{64}$/;

/* The displayed review an approval binds to: both hashes, each a SHA-256, or none. */
function approvalReview(body: { expectedContentSha256?: unknown; expectedFindingsSha256?: unknown }) {
  const content = body.expectedContentSha256, findings = body.expectedFindingsSha256;
  return typeof content === "string" && SHA256.test(content) && typeof findings === "string" && SHA256.test(findings)
    ? { expectedContentSha256: content, expectedFindingsSha256: findings }
    : null;
}

/**
 * GET — the project's one board, plus which panels have art that no longer
 * matches their text. Returns `{ board, staleSketchPanelIds, staleStillShotIds,
 * sketchEngines, handEditedPanelIds, libraryNames }`.
 *
 * `updateStoryboardPanel` deliberately does NOT clear art: re-captioning,
 * re-arrowing and reordering are free, and throwing away a good sketch because
 * a producer fixed a typo in the beat would be worse than keeping it. But
 * changing the PROMPT or the SEED does change what a sketch should look like,
 * and until now nothing said so -- the panel kept showing art from text that no
 * longer existed, with no tell at all.
 *
 * Derived here rather than in the browser because `storyboardPanelSourceSha256`
 * needs `node:crypto`. Nothing is stored: this is a read-time comparison, so no
 * digest moves and `StoryboardBoardV1` gains no field.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const board = await getStoryboardBoard(projectId);
  /*
   * The project's canvas, because the panel raster derives from it. Read here
   * rather than defaulted: this function computes the SAME sha the store does,
   * and a default would make the two disagree on any project that is not 16:9.
   */
  const project = await getProject(projectId);
  /*
   * THE STALENESS READ, BY THE BOARD'S ENGINE. One helper derives
   * the sha a panel would be drawn under now, the quick lane's or the
   * reference engine's (anchor and official character included), and the
   * store claims and adopts under the same derivation. A panel is stale when
   * that sha is not the one its picture was drawn under, or when nothing
   * could be drawn at all (no anchor yet on the reference engine).
   */
  const staleSketchPanelIds = await storyboardStaleSketchPanelIds(project, board);
  const staleStillShotIds = project ? staleFromSketchStillShotIds(project) : [];
  /* The engines this machine can draw with (#165), so the picker offers only those; saving and admission still decide. */
  const sketchEngines = storyboardSketchEnginesOn(currentRuntimePolicy().id);
  /*
   * WHAT THE BUILD READS A PLANNED PANEL'S CLIP FROM, so the board draws the
   * same move (`storyboardPanelMotionDisplay`): the planned panels whose words
   * a person edited, by the server's hash, and the library's names, which the
   * build keeps out of clip text. Read-only, like everything else here.
   */
  const handEditedPanelIds = board ? storyboardHandEditedPanelIds(board.panels) : [];
  const libraryNames = (await listCharacters()).map((character) => character.name);
  return NextResponse.json({
    board, staleSketchPanelIds, staleStillShotIds, sketchEngines, handEditedPanelIds, libraryNames,
  });
}

/**
 * POST — open the board.
 *
 * IDEMPOTENT BY CONSTRUCTION: the store returns the existing board rather than
 * replacing it, so a double click, a retried request or two tabs cannot discard
 * a board full of panels.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { title?: unknown } | null;
  const title = typeof body?.title === "string" ? body.title : "Storyboard";
  const invalid = validateStoryboardBoardTitle(title);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const board = await createStoryboardBoard(projectId, title);
  if (!board) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json({ board }, { status: 201 });
}

/**
 * PATCH — rename the board (`title`), edit its sheet (`sheet`) or a scene
 * band's setting or cast (`sceneSetting`, `sceneCast`), record or confirm style
 * candidates (`styleCandidates`, `styleConfirmed`), save its style contract with
 * its sketch settings (`styleContract`, `sketchFidelity?`, `sketchMedium?`,
 * `sketchEngine?`, `sketchFigures?`), or approve it (`approval`). Approving
 * (`true`) needs the `expectedContentSha256` and `expectedFindingsSha256` from
 * `GET …/storyboard-board/build` (else 428 `review-required`) and takes an optional `acknowledge`;
 * open blocks, a review that went stale, or a panel not yet sketched (or still drawing) are 409.
 *
 * ONE ROUTE, SEVERAL FIELDS, and that is deliberate rather than lazy. A separate
 * style route would be a new mutation export, which breaks BOTH the reviewed
 * baseline in `lib/recovery/public-alpha-route-mutation-manifest.json` and the
 * hard count asserted in its test. Extending this one costs neither.
 *
 * Title and style contract are NOT symmetric and are handled separately below: a title is
 * cosmetic, while the style contract composes into every panel's prompt and so
 * moves every panel's source SHA.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    title?: unknown;
    styleContract?: unknown;
    sketchFidelity?: unknown;
    sketchMedium?: unknown;
    sketchEngine?: unknown;
    sketchFigures?: unknown;
    sceneCast?: unknown;
    sceneSetting?: unknown;
    sheet?: unknown;
  styleCandidates?: unknown;
  styleConfirmed?: unknown;
    approval?: unknown;
    acknowledge?: unknown;
    expectedContentSha256?: unknown;
    expectedFindingsSha256?: unknown;
  } | null;

  /*
   * `Object.hasOwn`, not truthiness. Withdrawing approval sends
   * `{ approval: false }`, which a truthiness check would fall through to the
   * rename branch -- 400ing with a message about the title.
   */
  if (body && Object.hasOwn(body, "sheet")) {
    /* The sheet's rail and strip (#110): text around the panels, nothing a render reads. */
    const raw = body.sheet;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json({ error: "The sheet must be an object of text fields." }, { status: 400 });
    }
    const patch = pickStoryboardSheetEdit(raw as Record<string, unknown>);
    const invalid = validateStoryboardSheet(patch);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    const board = await setStoryboardSheet(projectId, patch);
    if (!board) return NextResponse.json({ error: "Board not found." }, { status: 404 });
    return NextResponse.json({ board });
  }

  if (body && Object.hasOwn(body, "sceneSetting")) {
    /*
     * Declaring WHERE a scene band is (#58). HASHED, unlike the cast arm below:
     * the words compose into every panel of the band on both lanes, so this
     * takes the contract's in-flight refusal, scoped to the band.
     */
    const setting = body.sceneSetting as { sceneNumber?: unknown; text?: unknown } | null;
    const sceneNumber = typeof setting?.sceneNumber === "number" ? setting.sceneNumber : NaN;
    if (!Number.isInteger(sceneNumber) || sceneNumber < 1) {
      return NextResponse.json({ error: "Scene number must be a whole number of 1 or more." }, { status: 400 });
    }
    if (typeof setting?.text !== "string") {
      return NextResponse.json({ error: "Scene setting must be text; send an empty string to clear it." }, { status: 400 });
    }
    const result = await setStoryboardSceneSetting(projectId, sceneNumber, setting.text);
    if (result.outcome === "missing") return NextResponse.json({ error: "Board not found." }, { status: 404 });
    if (result.outcome === "busy") {
      return NextResponse.json({
        error:
          `The setting changes every prompt in scene ${sceneNumber}, so it cannot be saved while `
          + `${result.renderingPanelIds.length} panel(s) of that scene are still sketching. `
          + "Wait for them to finish, then save.",
        renderingPanelIds: result.renderingPanelIds,
      }, { status: 409 });
    }
    return NextResponse.json({ board: result.board });
  }

  if (body && Object.hasOwn(body, "sceneCast")) {
    /*
     * Declaring who is in a scene band. Unlike the style contract, this is NOT
     * hashed -- it changes no sketch, because panels draw whatever their own
     * words describe -- so it needs no active-run guard.
     */
    const cast = body.sceneCast as { sceneNumber?: unknown; characterIds?: unknown } | null;
    const sceneNumber = typeof cast?.sceneNumber === "number" ? cast.sceneNumber : NaN;
    if (!Number.isInteger(sceneNumber) || sceneNumber < 1) {
      return NextResponse.json({ error: "Scene number must be a whole number of 1 or more." }, { status: 400 });
    }
    if (!Array.isArray(cast?.characterIds) || cast.characterIds.some((id) => typeof id !== "string")) {
      return NextResponse.json({ error: "Scene cast must be a list of character ids." }, { status: 400 });
    }
    const board = await setStoryboardSceneCast(projectId, sceneNumber, cast.characterIds);
    if (!board) return NextResponse.json({ error: "Board not found." }, { status: 404 });
    return NextResponse.json({ board });
  }

  if (body && Object.hasOwn(body, "approval")) {
    if (typeof body.approval !== "boolean") {
      return NextResponse.json({ error: "Approval must be true or false." }, { status: 400 });
    }
    /*
     * APPROVAL REFUSES OPEN BLOCKS (#175, rule A2). The artist may answer each
     * with a note in `acknowledge`; the refusal returns the open ones, so the
     * surface can show each and ask. `by` is not read from the body: this
     * route is the artist's, and since 2026-11-23 the store writes no other
     * approver (the one-shot lane that approved as "autopilot" is retired).
     */
    const parsed = parseStoryboardApprovalAcknowledgements(body.acknowledge);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    /*
     * AN APPROVAL NAMES THE REVIEW IT WAS GIVEN (Completion Matrix P0 #5, 2026-11-27). The build preview
     * (`GET .../storyboard-board/build`) returns `review: {contentSha256, findingsSha256}`, and the build panel sends
     * both back as `expectedContentSha256` and `expectedFindingsSha256` with its Approve press. The store refuses the
     * approval when the board's content or its findings no longer hash to them, so a press approves the board the
     * artist was shown and never a later one. A caller that names no review is refused, not approved: before this the
     * route passed none, and an approval bound whatever the board held when the request arrived. Withdrawing
     * (`approval: false`) grants nothing and needs no review.
     */
    const review = body.approval ? approvalReview(body) : null;
    if (body.approval && !review) {
      return NextResponse.json({
        error: "This approval names no board review, so nothing was approved. Approve the board from its build panel, "
          + "which sends the content and findings hashes of the preview it shows (expectedContentSha256 and "
          + "expectedFindingsSha256, from GET .../storyboard-board/build).",
        code: "review-required",
      }, { status: 428 });
    }
    let board;
    try {
      board = await setStoryboardBoardApproval(projectId, body.approval, {
        by: "artist",
        acknowledge: parsed.acknowledge,
        ...(review ?? {}),
      });
    } catch (error) {
      if (error instanceof StoryboardBoardApprovalBlockedError) {
        return NextResponse.json({
          error: error.message,
          openBlocks: error.openBlocks,
          findings: error.findings,
        }, { status: 409 });
      }
      if (error instanceof StoryboardBoardConflictError) {
        /* The board or its findings moved since the preview the artist read, or a Film board cannot be verified. */
        return NextResponse.json({ error: `${error.message} Nothing was approved.`, code: "stale-review" }, { status: 409 });
      }
      throw error;
    }
    if (!board) return NextResponse.json({ error: "Board not found." }, { status: 404 });
    return NextResponse.json({ board });
  }

  /*
   * STAGE 4, THE CONFIRMATION, and the offer it confirms (#80).
   *
   * Its own arm rather than a field on the contract write, for the reason the
   * store's mutator gives: candidates and a confirmation reach no composed
   * prompt, so neither can conflict with a panel in flight, and folding them in
   * would inherit a `busy` refusal for a write that cannot conflict.
   *
   * Handled BEFORE the contract arm so a single PATCH can carry both -- adopting
   * a direction is one producer action: this contract, confirmed.
   */
  if (body && (Object.hasOwn(body, "styleCandidates") || Object.hasOwn(body, "styleConfirmed"))) {
    const candidates = Object.hasOwn(body, "styleCandidates")
      ? parseStoryboardStyleCandidates(body.styleCandidates)
      : undefined;
    if (Object.hasOwn(body, "styleCandidates") && candidates === null) {
      return NextResponse.json(
        { error: "Style candidates must be a list of proposed directions." },
        { status: 400 },
      );
    }
    const confirmed = Object.hasOwn(body, "styleConfirmed")
      ? (typeof body.styleConfirmed === "string" && body.styleConfirmed.trim()
        ? body.styleConfirmed.trim().slice(0, 200)
        : null)
      : undefined;
    const board = await updateStoryboardBoardStyleCandidates(projectId, {
      ...(candidates ? { candidates } : {}),
      ...(confirmed !== undefined ? { confirmedCandidate: confirmed } : {}),
    });
    if (!board) return NextResponse.json({ error: "Board not found." }, { status: 404 });
    if (!Object.hasOwn(body, "styleContract")) return NextResponse.json({ board });
  }

  if (body && Object.hasOwn(body, "styleContract")) {
    const invalidContract = validateStoryboardBoardStyleContract(body.styleContract);
    if (invalidContract) {
      return NextResponse.json({ error: invalidContract }, { status: 400 });
    }
    const fidelity = STORYBOARD_SKETCH_FIDELITIES
      .find((entry) => entry.id === body.sketchFidelity)?.id;
    if (body.sketchFidelity !== undefined && !fidelity) {
      return NextResponse.json(
        { error: "That is not a sketch fidelity this board offers." },
        { status: 400 },
      );
    }
    const sketchMedium = isStoryboardSketchMedium(body.sketchMedium)
      ? body.sketchMedium
      : undefined;
    if (body.sketchMedium !== undefined && !sketchMedium) {
      return NextResponse.json(
        { error: "That is not a sketch medium this board offers." },
        { status: 400 },
      );
    }
    const sketchEngine = isStoryboardSketchEngine(body.sketchEngine) ? body.sketchEngine : undefined;
    if (body.sketchEngine !== undefined && !sketchEngine) {
      return NextResponse.json({ error: "That is not a sketch engine this board offers." }, { status: 400 });
    }
    const sketchFigures = isStoryboardSketchFigures(body.sketchFigures) ? body.sketchFigures : undefined;
    if (body.sketchFigures !== undefined && !sketchFigures) {
      return NextResponse.json({ error: "That is not a way of drawing figures this board offers." }, { status: 400 });
    }
    let result;
    try {
      result = await updateStoryboardBoardStyleContract(
        projectId,
        parseStoryboardStyleContract(body.styleContract),
        fidelity,
        sketchMedium,
        sketchEngine,
        sketchFigures,
      );
    } catch (error) {
      if (error instanceof StoryboardSketchEngineHardwareError) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      throw error;
    }
    if (result.outcome === "missing") {
      return NextResponse.json({ error: "Board not found." }, { status: 404 });
    }
    if (result.outcome === "busy") {
      /*
       * Named panels rather than a bare 409. Saving the contract mid-render
       * would drive each rendering panel to a terminal failure and discard art
       * the GPU had already produced, so the refusal has to tell the producer
       * exactly what to wait for.
       */
      return NextResponse.json({
        error:
          `The style contract changes every panel's prompt, so it cannot be saved while `
          + `${result.renderingPanelIds.length} panel(s) are still sketching. `
          + "Wait for them to finish, then save.",
        renderingPanelIds: result.renderingPanelIds,
      }, { status: 409 });
    }
    return NextResponse.json({ board: result.board });
  }

  const invalid = validateStoryboardBoardTitle(body?.title);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const board = await updateStoryboardBoardTitle(projectId, body!.title as string);
  if (!board) return NextResponse.json({ error: "Board not found." }, { status: 404 });
  return NextResponse.json({ board });
}
