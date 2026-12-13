import {
  addStoryboardPanel,
  createStoryboardBoard,
  deleteStoryboardPanel,
  getProject,
} from "@/lib/projects/store";
import {
  STORYBOARD_MAX_PANELS,
  clampStoryboardHold,
} from "@/lib/projects/storyboard-board-types";
import type { StoryboardBoardV1 } from "@/lib/projects/storyboard-board-types";
import { storyboardImportTooLong, type StoryboardImportTooLong, type StoryboardShot } from "@/lib/projects/storyboard";

/**
 * A PASTED STORYBOARD BECOMES PANELS, NOT SHOTS.
 *
 * There used to be two doors into a project's shot list. The board processor,
 * `buildProjectFromStoryboardBoard`, is approve-gated, seeds the locked look,
 * carries each panel's `shotSize` into the keyframe prompt, runs the framing
 * warnings and writes an empty cast as "nobody". The markdown importer went
 * straight to `createShotsFromStoryboard` and did none of it -- verified by
 * executing both on one project:
 *
 *   - it created shots while the board's `approvedAt` was null, because it
 *     never read approval at all;
 *   - the built prompt was "An empty platform at dawn, wet tiles. cinematic
 *     music video" where the board lane produced the same beat plus the whole
 *     locked look;
 *   - `cast-staged-too-wide` produced a warning on the board and NOTHING on the
 *     equivalent import, because there is no panel and so no `shotSize`;
 *   - imported shots left `motionPrompt` null, so `resolvedLtxMotionPrompt`
 *     fell back to the KEYFRAME text -- which names the character, and
 *     AGENTS.md section 9 records that a name in clip text is SUNG.
 *
 * So the import now writes PANELS and stops. The producer sees them on the
 * board, sketches them, approves, and builds through the one processor. Every
 * gate above then applies for free, and there is one writer of shots again
 * rather than a second copy of the rule (AGENTS.md 8a).
 *
 * `createShotsFromStoryboard` is deleted in the same commit rather than left
 * exported, because a dead writer inside a live module is exactly what the
 * module-level reachability scanner cannot see.
 */

export type StoryboardImportOutcome =
  | { readonly outcome: "no-project" }
  | { readonly outcome: "board-not-empty"; readonly panelCount: number }
  | { readonly outcome: "too-many-panels"; readonly panelCount: number }
  | { readonly outcome: "too-long"; readonly tooLong: readonly StoryboardImportTooLong[] }
  | {
    readonly outcome: "imported";
    readonly board: StoryboardBoardV1;
    readonly panelCount: number;
    readonly notes: readonly string[];
  };

export async function importStoryboardPanels(input: {
  readonly projectId: string;
  readonly shots: readonly StoryboardShot[];
  /** Clear the board's existing panels first. The producer is asked before this. */
  readonly replace?: boolean;
}): Promise<StoryboardImportOutcome> {
  const project = await getProject(input.projectId);
  if (!project) return { outcome: "no-project" };
  /*
   * EVERY PANEL FITS, OR NOTHING IS WRITTEN (#151). The parser no longer cuts a
   * long block to fit, and `addStoryboardPanel` refuses a long one by throwing
   * -- after the panels before it are written and, on a replace, after the old
   * board is cleared. So the whole paste is measured first, against the same
   * limits, and refused before the board is created, cleared or written.
   */
  const tooLong = storyboardImportTooLong(input.shots);
  if (tooLong.length > 0) return { outcome: "too-long", tooLong };

  /* Import implies a board; creating one is idempotent and never overwrites. */
  const board = project.storyboardBoard
    ?? await createStoryboardBoard(input.projectId, "Imported storyboard");
  if (!board) return { outcome: "no-project" };

  if (board.panels.length > 0 && !input.replace) {
    return { outcome: "board-not-empty", panelCount: board.panels.length };
  }
  if (input.shots.length > STORYBOARD_MAX_PANELS) {
    return { outcome: "too-many-panels", panelCount: input.shots.length };
  }

  const notes: string[] = [];

  if (input.replace && board.panels.length > 0) {
    /*
     * Deleting one at a time so `deleteStoryboardPanel`'s own conflict check
     * runs: a panel mid-sketch refuses, rather than having its finished PNG
     * thrown away by a bulk clear.
     */
    for (const panel of [...board.panels]) {
      await deleteStoryboardPanel(input.projectId, panel.id);
    }
  }

  let written = 0;
  for (const shot of input.shots) {
    const beat = shot.label?.trim() || shot.sectionLabel?.trim() || `Panel ${written + 1}`;
    /*
     * THE KEYFRAME TEXT BECOMES THE PANEL'S WORDS, which is the same direction
     * the board lane runs: a panel's prose is the sketch prompt AND the source
     * the keyframe prompt is composed from. The clip text is NOT carried over --
     * `composeStoryboardMotionPrompt` builds it from the panel's own words with
     * names removed plus the camera sentence, which is the measured-correct
     * behaviour and the reason a name no longer reaches the audio track.
     */
    const sketchPrompt = shot.prompt?.trim();
    if (!sketchPrompt) continue;

    const motion = shot.motionPrompt?.trim() ?? "";
    const stored = await addStoryboardPanel(input.projectId, {
      beat,
      sketchPrompt,
      /*
       * THE MANIFEST'S MOTION COLUMN, CARRIED (#110). Until 2026-09-02 this was
       * dropped with a note, because the board wrote clip text from the sketch
       * prompt alone and a name in that column would be sung. The composer
       * that Build uses now takes the motion line THROUGH the same name
       * stripping as the visual action, so the column can survive.
       */
      ...(motion.length > 0 ? { motion } : {}),
      ...(typeof shot.sceneNumber === "number" ? { sceneNumber: shot.sceneNumber } : {}),
      /*
       * The document's own timing, clamped to what a take can render. The
       * parser gives seconds; `clampStoryboardHold` is the same gate the board
       * applies to a hand-typed hold.
       */
      ...(Number.isFinite(shot.end - shot.start) && shot.end > shot.start
        ? { holdSeconds: clampStoryboardHold(shot.end - shot.start) }
        : {}),
      /*
       * NO camera and NO shotSize, deliberately.
       *
       * `StoryboardShot.cameraMove` is documented as "deliberately empty:
       * imported direction is planning evidence, not a render binding", and a
       * pasted document has no shot-size vocabulary at all. Minting either
       * would claim a decision the document never made. Both are reported
       * below instead, and an unsized cast panel now raises
       * `cast-without-shot-size` at build time, so the producer is told twice.
       */
    });
    if (stored) written += 1;
  }

  if (written === 0) return { outcome: "board-not-empty", panelCount: 0 };

  notes.push(
    `${written} panel${written === 1 ? "" : "s"} imported. No shot size was selected. Set it on the board before you build: `
    + "a cast panel with no shot size draws wide, where a face measures 46 pixels.",
  );
  const writtenShots = input.shots.filter((shot) => shot.prompt?.trim());
  for (const shot of writtenShots) {
    const direction = shot.camera?.trim();
    if (direction) {
      notes.push(
        `${shot.label?.trim() || shot.sectionLabel?.trim() || "Panel"}: supplied camera “${direction}” is planning direction, `
        + "not a supported saved camera move. The panel starts at static; choose its camera move on the board before you build.",
      );
    }
  }
  const withoutCamera = writtenShots.filter((shot) => !shot.camera?.trim()).length;
  if (withoutCamera > 0) {
    notes.push(
      `${withoutCamera} panel${withoutCamera === 1 ? "" : "s"}: no camera direction was supplied. `
      + "The camera starts at static; choose another move on the board if needed.",
    );
  }
  const carried = input.shots.filter((shot) => shot.motionPrompt?.trim()).length;
  if (carried > 0) {
    notes.push(
      `${carried} panel${carried === 1 ? " carries its" : "s carry their"} motion line from the source. `
      + "Build folds it into the clip text after the visual action, with character names removed, "
      + "because a name in clip text is sung.",
    );
  }

  const updated = await getProject(input.projectId);
  const finalBoard = updated?.storyboardBoard;
  if (!finalBoard) return { outcome: "no-project" };
  return { outcome: "imported", board: finalBoard, panelCount: written, notes };
}
