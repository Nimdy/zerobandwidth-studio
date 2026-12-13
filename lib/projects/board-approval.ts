import { hasFilmBoardPanels } from "./film-board-types";
import { filmBoardCurrentSources, filmBoardProjectErrors, type FilmBoardCurrentSources } from "./film-board-sources";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { projectCastPolicy } from "./cast-policy";
import {
  lintStoryboardBoard,
  STORYBOARD_STRUCTURAL_FINDING_CODES,
  storyboardAcknowledgementKey,
  storyboardFindingKey,
  type StoryboardBoardFinding,
  type StoryboardBoardLintDesign,
  type StoryboardBoardLintSection,
} from "./board-lint";
import {
  storyboardBoardSketchEngine,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchFigures,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  storyboardSceneSetting,
  type StoryboardBoardApprovalV1,
  type StoryboardBoardV1,
} from "./storyboard-board-types";
import { storyboardPanelSourceSha256, storyboardPanelSourceSnapshot } from "./storyboard-panel-contract";
import { storyboardHandEditedPanelIds } from "./planning/compose-panel";
import type { Project } from "./types";

/**
 * WHAT AN APPROVAL APPROVES, AND WHEN IT STOPS (#175; design §10.4, rules A1/A2/A7).
 *
 * `approvedAt` was a timestamp nothing ever cleared, so it said "someone once
 * pressed Approve" and every reader took it to mean "this board is approved".
 * `e20174a7` was approved before any of its panels existed and still read
 * approved and buildable after 42 were written under it.
 *
 * An approval now carries the sha of the board's CONTENT: what the build turns
 * into shots and what the sketches were drawn from. The store's single write
 * path clears it whenever that sha moves (`writeDb`), and the build refuses a
 * sha that no longer matches (belt and braces, and the only thing that can see
 * a composer change after a deploy).
 *
 * The content deliberately EXCLUDES render state -- `art`, `artRunId`,
 * `lastRunId`, `renderError` -- so a sketch finishing does not withdraw the
 * approval of the board it was drawn for, and excludes side-records (the
 * animatic, the sheet, concepts, directions, casting talk, the treatment card,
 * the board's title), none of which reach a shot.
 *
 * THE TEST FOR "CONTENT" IS WHAT THE BUILD READS, not what the sketch reads.
 * Two panel fields are invisible to the sketch source and still change the
 * built shot, so both are hashed here explicitly:
 *   - `beat`. It looks like a caption and is not one: `castOnPanel` casts any
 *     character the beat names, so renaming "the platform" to "Zero on the
 *     platform" puts Zero in the shot.
 *   - `subjectArrows`. The build writes the red arrows into the motion prompt
 *     and the mover's first-frame placement. Only their geometry; an arrow's
 *     `note` is caption-only and reaches nothing.
 *
 * A KNOWN COST. Each panel's sketch source sha carries the sketch composer's
 * output and `STORYBOARD_SKETCH_STYLE_VERSION`, so a deploy that rewords the
 * sketch composer makes every new-style approval stale: the build refuses it
 * and the next board write clears it. That is accepted (the approved sketches
 * no longer describe what would be drawn), and the surfaces say so rather than
 * blaming the artist's board. Legacy approvals are compared before-and-after
 * one write, so a composer change alone never clears them.
 */

type ApprovalProject = Pick<
  Project,
  "id" | "width" | "height" | "fps" | "song" | "storyboardBoard" | "kind" | "castPolicy" | "shots" | "treatment" | "brief" | "targetDurationSeconds"
>;

/**
 * Each panel's sketch source is hashed exactly as the sketch CAS hashes it, so
 * a contract, band setting, medium, fidelity, figures or cast-policy change
 * moves this sha for the same reason it moves the panel's art token. A panel
 * whose source cannot be composed hashes to a stable marker rather than
 * throwing: this runs inside the store's write path, and an approval check must
 * never be the reason a write fails.
 */
function panelSourceSha256(
  project: ContentInputs["project"],
  board: StoryboardBoardV1,
  panel: StoryboardBoardV1["panels"][number],
  nobody: boolean,
): string {
  try {
    return storyboardPanelSourceSha256(storyboardPanelSourceSnapshot(
      project,
      panel,
      storyboardBoardStyleContract(board),
      storyboardBoardSketchFidelity(board),
      storyboardBoardSketchMedium(board),
      storyboardSceneSetting(board, panel.sceneNumber),
      nobody,
      storyboardBoardSketchFigures(board),
    ));
  } catch (error) {
    return `uncomposable:${error instanceof Error ? error.message : String(error)}`;
  }
}

interface ContentInputs {
  readonly project: { readonly id: string; readonly width: number; readonly height: number; readonly fps: number };
  readonly board: StoryboardBoardV1;
  readonly song: { readonly ref: unknown; readonly durationSeconds: number } | null;
  readonly nobody: boolean;
  readonly filmSources: FilmBoardCurrentSources | null;
}

function contentSha256({ project, board, song, nobody, filmSources }: ContentInputs): string {
  const content = {
    version: 1,
    panels: board.panels.map((panel) => ({
      id: panel.id,
      order: panel.order,
      sceneNumber: panel.sceneNumber,
      beat: panel.beat,
      sourceSha256: panelSourceSha256(project, board, panel, nobody),
      holdSeconds: panel.holdSeconds ?? null,
      motion: panel.motion ?? null,
      camera: panel.camera ?? null,
      cameraDestination: panel.cameraDestination ?? null,
      castExcluded: panel.castExcluded === true,
      subjectPlacement: panel.subjectPlacement ?? null,
      subjectPosture: panel.subjectPosture ?? null,
      shotSize: panel.shotSize ?? null,
      subjectArrows: (panel.subjectArrows ?? []).map(({ from, to }) => ({ from, to })),
    })),
    styleContract: board.styleContract ?? null,
    sceneSetting: board.sceneSetting ?? {},
    sceneCast: board.sceneCast ?? {},
    sketch: {
      fidelity: storyboardBoardSketchFidelity(board),
      medium: storyboardBoardSketchMedium(board),
      engine: storyboardBoardSketchEngine(board),
      figures: storyboardBoardSketchFigures(board),
      anchorSha256: board.sketchAnchor?.sha256 ?? null,
    },
    /* A different song is a different piece to time against, so it is content. */
    song: song ? { ref: song.ref, durationSeconds: song.durationSeconds } : null,
  };
  /* Film build inputs include its explicit frame clock, exact script and structured visual plan.
   * Leave the old content object/hash byte-identical when no Film metadata exists. */
  const versioned = hasFilmBoardPanels(board) ? { version: 2, kind: "film-board@1", fps: project.fps, filmSources, content,
    filmPanels: board.panels.map((panel) => ({ id: panel.id, film: panel.film ?? null, plan: panel.plan ?? null })) } : content;
  /* The round trip drops `undefined`, which the canonical encoder refuses. */
  return stableJsonSha256(JSON.parse(JSON.stringify(versioned)));
}

function songOf(project: ApprovalProject): ContentInputs["song"] {
  return project.song ? { ref: project.song.ref, durationSeconds: project.song.durationSeconds } : null;
}

function nobodyOf(project: ApprovalProject): boolean {
  return projectCastPolicy(project) === "none";
}

/** The content identity an approval binds to, or null when the project has no board. */
export function storyboardBoardContentSha256(project: ApprovalProject): string | null {
  const board = project.storyboardBoard;
  if (!board) return null;
  return contentSha256({ project, board, song: songOf(project), nobody: nobodyOf(project), filmSources: filmBoardCurrentSources(project) });
}

/**
 * Every deterministic finding on the project's board, in a stable order.
 *
 * `context` is what a Director board was planned from (its accepted design and
 * section plan) plus library names for W22; the server reads it through
 * `storyboardBoardFindingsNow`, and a hand board has none. Pure: the hand-edit
 * test (design §7.4 R7) is computed here because this module may hash and the
 * rules module, which the browser imports, may not -- through the composer's
 * one definition of it (`storyboardHandEditedPanelIds`), which the store and
 * the build read too.
 */
export function storyboardBoardFindings(
  project: ApprovalProject,
  context: {
    readonly design?: StoryboardBoardLintDesign | null;
    readonly sections?: readonly StoryboardBoardLintSection[] | null;
    readonly libraryNames?: readonly string[];
  } = {},
): StoryboardBoardFinding[] {
  const board = project.storyboardBoard;
  if (!board) return [];
  return lintStoryboardBoard({
    board,
    songDurationSeconds: project.song?.durationSeconds ?? null,
    fps: project.fps,
    nobody: nobodyOf(project),
    design: context.design ?? null,
    sections: context.sections ?? null,
    libraryNames: context.libraryNames,
    handEditedPanelIds: storyboardHandEditedPanelIds(board.panels),
  });
}

export function storyboardFindingsSnapshotSha256(findings: readonly StoryboardBoardFinding[]): string {
  return stableJsonSha256(JSON.parse(JSON.stringify(findings)));
}

export interface StoryboardApprovalState {
  /** The build may treat this board as approved. */
  readonly approved: boolean;
  /** Approved before approvals carried a content sha (A7): valid until the first content edit. */
  readonly legacy: boolean;
  /**
   * An approval record exists but no longer matches the board: its song was
   * swapped outside the store, or a deploy changed how sketches are composed.
   */
  readonly stale: boolean;
  readonly by: "artist" | "autopilot" | null;
  readonly at: string | null;
}

/**
 * THE ONE VALIDITY RULE. Approved means a legacy `approvedAt` with no record
 * (A7), or a record whose content sha equals the board's sha now. Readers that
 * say "approved" to a producer or the Director should ask this rather than
 * reading `approvedAt`.
 */
export function storyboardApprovalState(project: ApprovalProject): StoryboardApprovalState {
  const board = project.storyboardBoard;
  const none = { approved: false, legacy: false, stale: false, by: null, at: null } as const;
  if (!board) return none;
  const approval = board.approval ?? null;
  if (approval) {
    const film = hasFilmBoardPanels(board);
    const fresh = approval.contentSha256 === storyboardBoardContentSha256(project)
      && (!film || approval.contentVersion === "film-board@1" && filmBoardProjectErrors(project).length === 0);
    return { approved: fresh, legacy: false, stale: !fresh, by: approval.by, at: approval.at };
  }
  if (board.approvedAt) return hasFilmBoardPanels(board)
    ? { approved: false, legacy: false, stale: true, by: null, at: board.approvedAt }
    : { approved: true, legacy: true, stale: false, by: null, at: board.approvedAt };
  return none;
}

/** BLOCK findings no recorded acknowledgement answers. */
export function openStoryboardBlocks(
  findings: readonly StoryboardBoardFinding[],
  acknowledged: StoryboardBoardApprovalV1["acknowledged"],
): StoryboardBoardFinding[] {
  const answered = new Set(acknowledged.map(storyboardAcknowledgementKey));
  return findings.filter((finding) => finding.severity === "block" && !answered.has(storyboardFindingKey(finding)));
}

/**
 * The findings that refuse a BUILD under this approval.
 *
 * A current approval: every BLOCK its record does not acknowledge. A legacy
 * approval (no record, so nothing could have been acknowledged): only the
 * STRUCTURAL rules -- the design says both "`decdcc9d` builds as today" and
 * "`e20174a7` is refused by its named BLOCKs the next time a build runs", and
 * those agree only if a legacy board's shape is still checked while its words
 * are reported. So `e20174a7` is refused by T1 and T3, and `decdcc9d` builds
 * and reports P2 and T3b.
 */
export function storyboardBuildRefusals(
  findings: readonly StoryboardBoardFinding[],
  project: ApprovalProject,
): StoryboardBoardFinding[] {
  const approval = project.storyboardBoard?.approval ?? null;
  if (approval) return openStoryboardBlocks(findings, approval.acknowledged);
  return findings.filter((finding) => finding.severity === "block" && STORYBOARD_STRUCTURAL_FINDING_CODES.has(finding.code));
}

/* -------------------------------------------------------------------------- *
 * THE CENTRAL RESET, used by the store's `readDb`/`writeDb` and nowhere else.
 * -------------------------------------------------------------------------- */

/**
 * What an approved project's board looked like when the db was read. The board
 * is held by REFERENCE: every board writer in the store replaces the board
 * rather than editing it (the type is readonly throughout), so an unchanged
 * reference is an unchanged board and the sha need not be recomputed on every
 * write. The song is COPIED because one writer (`commitProjectBeatGrid`) edits
 * the song object in place; the beat grid is not content, the ref and length are.
 */
export interface StoryboardApprovalBaseline {
  readonly board: StoryboardBoardV1;
  readonly song: ContentInputs["song"];
  readonly songKey: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly nobody: boolean;
  readonly filmSources: FilmBoardCurrentSources | null;
}

function songKey(song: ContentInputs["song"]): string {
  return song ? JSON.stringify([song.ref, song.durationSeconds]) : "";
}

function hasAnyApproval(board: StoryboardBoardV1 | null | undefined): board is StoryboardBoardV1 {
  return Boolean(board && (board.approvedAt || board.approval));
}

/** Captured at read, for approved boards only. Cheap: a reference and a few scalars. */
export function storyboardApprovalBaseline(project: ApprovalProject): StoryboardApprovalBaseline | null {
  const board = project.storyboardBoard;
  if (!hasAnyApproval(board)) return null;
  const song = songOf(project);
  return {
    board,
    song: song ? JSON.parse(JSON.stringify(song)) : null,
    songKey: songKey(song),
    width: project.width,
    height: project.height,
    fps: project.fps,
    nobody: nobodyOf(project),
    filmSources: filmBoardCurrentSources(project),
  };
}

/**
 * Whether a write must clear this project's approval (`"clear"`) or leave it
 * (`"keep"`).
 *
 * A record is checked against its OWN sha, so the approval setter -- which
 * writes the sha of the board it approved -- is never cleared by its own write.
 * A legacy approval has no sha, so its board is compared with the board as it
 * was read (A7: valid until the first content edit).
 */
export function storyboardApprovalAfterWrite(
  project: ApprovalProject,
  baseline: StoryboardApprovalBaseline | null,
): "keep" | "clear" {
  const board = project.storyboardBoard;
  if (!hasAnyApproval(board)) return "keep";
  const song = songOf(project);
  const nobody = nobodyOf(project);
  const filmSources = filmBoardCurrentSources(project);
  const untouched = baseline !== null
    && baseline.board === board
    && baseline.songKey === songKey(song)
    && baseline.width === project.width
    && baseline.height === project.height
    && baseline.fps === project.fps
    && baseline.nobody === nobody
    && JSON.stringify(baseline.filmSources) === JSON.stringify(filmSources);
  if (hasFilmBoardPanels(board) && (!board.approval || board.approval.contentVersion !== "film-board@1" || filmBoardProjectErrors(project).length)) return "clear";
  if (untouched) return "keep";
  const now = contentSha256({ project, board, song, nobody, filmSources });
  if (board.approval) return board.approval.contentSha256 === now ? "keep" : "clear";
  /*
   * LEGACY with no baseline: an `approvedAt` that appeared inside this very
   * write without a record. No writer does that (the setter always writes a
   * record), so there is nothing to compare against; leave it rather than guess.
   */
  if (!baseline) return "keep";
  const before = contentSha256({
    project: { id: project.id, width: baseline.width, height: baseline.height, fps: baseline.fps },
    board: baseline.board,
    song: baseline.song,
    nobody: baseline.nobody,
    filmSources: baseline.filmSources,
  });
  return before === now ? "keep" : "clear";
}
