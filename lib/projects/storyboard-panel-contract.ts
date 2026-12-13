import { createHash } from "node:crypto";
import type { StoryboardStyleContractV1 } from "@/lib/projects/storyboard-style-contract";
import {
  isStoryboardShotSize,
  type StoryboardSketchMedium,
  isStoryboardSubjectPlacement,
  isStoryboardSubjectPosture,
  validateStoryboardCameraDestination,
  type StoryboardSketchFidelity,
  type StoryboardSketchFigures,
} from "@/lib/projects/storyboard-board-types";
import { validateStoryboardPanelHoldSeconds } from "@/lib/projects/storyboard-board-contracts";
import { validatePromptText } from "./prompt-text";
import {
  STORYBOARD_MAX_BEAT_CHARS,
  storyboardPanelRaster,
  STORYBOARD_MAX_SEED,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  STORYBOARD_MAX_MOTION_CHARS,
  STORYBOARD_MAX_SUBJECT_ARROWS,
  STORYBOARD_MAX_ARROW_NOTE_CHARS,
  STORYBOARD_SKETCH_STYLE_VERSION,
  composeStoryboardSketchPrompt,
  isStoryboardCameraMoveId,
  type StoryboardPanelV1,
  type StoryboardSubjectArrowV1,
} from "./storyboard-board-types";

/**
 * The exact source a panel's sketch is rendered from, and its content identity.
 *
 * ## What is IN the snapshot, and why each thing is
 *
 * This is the CAS token for the panel's render slot: a Run claims against a SHA,
 * and a claim whose SHA no longer matches comes back `diverged` instead of
 * overwriting art that was made from different inputs. So the snapshot must
 * contain everything that changes the PIXELS, and nothing that does not.
 *
 * IN:
 *   - the composed prompt, not the raw one, because the style clause is part of
 *     what was submitted;
 *   - `sketchStyleVersion`, so re-wording the style clause is visible as a
 *     divergence rather than a silent change of output;
 *   - the seed and the raster.
 *
 * OUT, deliberately:
 *   - `beat`, `camera` and `subjectArrows`. None of them reaches the prompt
 *     (`composeStoryboardSketchPrompt` never mentions the camera, and a test
 *     asserts that for all thirteen moves). Including them would make retitling
 *     a panel or nudging an arrow invalidate perfectly good art and force a
 *     re-render for nothing.
 *   - `order` and `sceneNumber`, for the same reason: reordering a board must
 *     not throw its art away.
 *
 * That asymmetry is the point. The producer can re-caption, re-arrow and
 * reorder freely; only changing what the model actually sees costs a render.
 */

export interface StoryboardPanelSourceSnapshot {
  readonly projectId: string;
  readonly panelId: string;
  readonly composedPrompt: string;
  readonly sketchStyleVersion: number;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
}

/*
 * The raster lives in `storyboard-board-types.ts` because the ARROW OVERLAY
 * needs it to build its viewBox, and that runs in the browser while this module
 * imports `node:crypto`. Re-exported here so the source snapshot and every
 * existing importer still read it from one place.
 */
export { STORYBOARD_PANEL_HEIGHT, STORYBOARD_PANEL_WIDTH } from "./storyboard-board-types";

/*
 * THE STYLE CONTRACT IS A REQUIRED THIRD ARGUMENT, AND THAT IS THE POINT.
 *
 * The obvious design -- widen `project` to `Pick<Project, "id" | "storyboardBoard">`
 * and read the contract off it -- COMPILES EVERYWHERE AND IS WRONG.
 * `storyboardBoard` is OPTIONAL on `Project`, so the two synthesised call sites
 * that pass a bare `{ id: projectId }` would keep type-checking while hashing a
 * contract-less snapshot, and the store would hash a contract-bearing one. Every
 * claim would then return `diverged` forever and every panel on a contracted
 * board would be permanently unrenderable, behind the message "The panel changed
 * after this Run was prepared. Try again."
 *
 * A separate required parameter cannot be forgotten: it is a compile error at
 * every one of the four call sites. Pass `null` to mean "this board has no
 * contract" and get byte-identical output to before contracts existed.
 *
 * Note what is NOT here: the contract is not a snapshot KEY. Its text is inside
 * `composedPrompt`, which is already hashed, so the seven-key shape and the
 * `exactObjectKeys` gate in the payload parser both stay exactly as they were --
 * and a board with no contract keeps every SHA it already had.
 */
export function storyboardPanelSourceSnapshot(
  /*
   * WIDTH AND HEIGHT ARE REQUIRED, for the same reason `fidelity` and `medium`
   * below are: a default would make "the caller forgot" indistinguishable from
   * "this project is 16:9", and the two sides of the CAS would hash different
   * bytes forever.
   *
   * That is not hypothetical here. Two callers passed `{ id: projectId }` while
   * the store passed the real project -- which agrees by luck on a 16:9 canvas
   * and diverges permanently on a portrait one. Requiring the fields made tsc
   * name both.
   */
  project: { readonly id: string; readonly width: number; readonly height: number },
  /* `shotSize` joins the Pick because it changes the composed prompt, and the
   * composed prompt is the CAS token. */
  panel: Pick<
    StoryboardPanelV1,
    "id" | "sketchPrompt" | "seed" | "shotSize" | "subjectPlacement" | "subjectPosture"
  >,
  styleContract: StoryboardStyleContractV1 | null,
  /*
   * REQUIRED, for the same reason the contract is: a default here would make
   * "the caller forgot" indistinguishable from "this board is on the default",
   * and the two sides of the CAS would hash different bytes forever.
   */
  fidelity: StoryboardSketchFidelity,
  /* Required for exactly the same reason as `fidelity` above. */
  medium: StoryboardSketchMedium,
  /*
   * THE BAND'S SETTING, required and "" when there is none (#58). It is inside
   * the composed prompt, so it is inside the CAS token, so a defaulted argument
   * here would let one caller hash the setting and another hash its absence --
   * the permanent `diverged` this file's other required arguments exist to
   * prevent. Pass `storyboardSceneSetting(board, panel.sceneNumber)`.
   */
  sceneSetting: string,
  /*
   * THE PIECE HAS NOBODY IN IT (`castPolicy: "none"`), required for the same
   * reason as every argument above: it changes the composed prompt, the
   * composed prompt is the CAS token, and a default would let the store hash
   * a figure while the stale reading hashes its absence. Pass
   * `projectCastPolicy(project) === "none"`.
   */
  nobody: boolean,
  /* HOW FIGURES ARE DRAWN (#165), required for the same reason; "people" composes nothing. */
  figures: StoryboardSketchFigures,
): StoryboardPanelSourceSnapshot {
  return Object.freeze({
    projectId: project.id,
    panelId: panel.id,
    composedPrompt: composeStoryboardSketchPrompt(
      panel.sketchPrompt, styleContract, fidelity, panel, medium, sceneSetting, nobody, figures ?? "people",
    ),
    sketchStyleVersion: STORYBOARD_SKETCH_STYLE_VERSION,
    seed: panel.seed,
    ...storyboardPanelRaster(project),
  });
}

/** Stable content identity for one panel's sketch source. */
export function storyboardPanelSourceSha256(
  snapshot: StoryboardPanelSourceSnapshot,
): string {
  /*
   * Field order is written out rather than spread, exactly as the item contract
   * does it: JSON.stringify preserves insertion order, so a spread would make
   * the digest depend on how the object happened to be built.
   */
  return createHash("sha256").update(JSON.stringify({
    projectId: snapshot.projectId,
    panelId: snapshot.panelId,
    composedPrompt: snapshot.composedPrompt,
    sketchStyleVersion: snapshot.sketchStyleVersion,
    seed: snapshot.seed,
    width: snapshot.width,
    height: snapshot.height,
  })).digest("hex");
}

/* -------------------------------------------------------------------------- *
 * Validation. Every rule states what was given and what is needed, because a
 * refusal a producer cannot act on is a refusal they work around.
 * -------------------------------------------------------------------------- */

function textError(
  value: unknown,
  label: string,
  max: number,
  { allowEmpty = false } = {},
): string | null {
  if (typeof value !== "string") return `${label} must be text.`;
  if (!allowEmpty && value.trim().length === 0) return `${label} cannot be empty.`;
  if (value.length > max) {
    return `${label} is ${value.length} characters; the limit is ${max}.`;
  }
  /*
   * CONTROL CHARACTERS, which this never checked and the shot side always did.
   *
   * A panel's beat and prompt ride into `composedPrompt` and therefore into the
   * hashed source token, so a NUL or an escape sequence in them is exactly the
   * class `validatePromptText` exists to stop -- it just was not applied here.
   * Latent while every panel came from a producer typing into a form; reachable
   * the moment a PASTED storyboard became panels, which is what the markdown
   * importer now does.
   *
   * The same rule, from the same module, rather than a second regex.
   */
  const unsafe = validatePromptText(value, "draft");
  if (unsafe) return `${label}: ${unsafe}`;
  return null;
}

function normalisedPointError(value: unknown, label: string): string | null {
  if (!value || typeof value !== "object") return `${label} must be a point.`;
  const point = value as { x?: unknown; y?: unknown };
  for (const axis of ["x", "y"] as const) {
    const n = point[axis];
    if (typeof n !== "number" || !Number.isFinite(n)) {
      return `${label}.${axis} must be a number.`;
    }
    // Normalised to the panel's own frame, so anything outside 0..1 would draw
    // off the art.
    if (n < 0 || n > 1) return `${label}.${axis} must be between 0 and 1.`;
  }
  return null;
}

export function validateStoryboardSubjectArrows(value: unknown): string | null {
  if (!Array.isArray(value)) return "Subject arrows must be a list.";
  if (value.length > STORYBOARD_MAX_SUBJECT_ARROWS) {
    return `A panel holds at most ${STORYBOARD_MAX_SUBJECT_ARROWS} subject arrows.`;
  }
  const seen = new Set<string>();
  for (const [index, entry] of value.entries()) {
    if (!entry || typeof entry !== "object") return `Subject arrow ${index + 1} is not an arrow.`;
    const arrow = entry as Partial<StoryboardSubjectArrowV1>;
    if (typeof arrow.id !== "string" || arrow.id.trim().length === 0) {
      return `Subject arrow ${index + 1} needs an id.`;
    }
    if (seen.has(arrow.id)) return `Subject arrow ids must be unique; ${arrow.id} repeats.`;
    seen.add(arrow.id);
    const from = normalisedPointError(arrow.from, `Subject arrow ${index + 1} start`);
    if (from) return from;
    const to = normalisedPointError(arrow.to, `Subject arrow ${index + 1} end`);
    if (to) return to;
    const note = textError(arrow.note ?? "", `Subject arrow ${index + 1} note`, STORYBOARD_MAX_ARROW_NOTE_CHARS, { allowEmpty: true });
    if (note) return note;
    const a = arrow.from as { x: number; y: number };
    const b = arrow.to as { x: number; y: number };
    if (a.x === b.x && a.y === b.y) {
      return `Subject arrow ${index + 1} has no length, so it would draw nothing.`;
    }
  }
  return null;
}

export function validateStoryboardSeed(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return "Seed must be a whole number.";
  if (value < 0 || value > STORYBOARD_MAX_SEED) {
    return `Seed must be from 0 to ${STORYBOARD_MAX_SEED}.`;
  }
  return null;
}

export interface StoryboardPanelInputShape {
  readonly castExcluded?: boolean;
  readonly beat?: unknown;
  readonly sketchPrompt?: unknown;
  readonly motion?: unknown;
  readonly cameraDestination?: unknown;
  readonly sceneNumber?: unknown;
  readonly camera?: unknown;
  readonly seed?: unknown;
  readonly holdSeconds?: unknown;
  readonly shotSize?: unknown;
  readonly subjectPlacement?: unknown;
  readonly subjectPosture?: unknown;
  readonly subjectArrows?: unknown;
  /** A Film panel (its `film` record, or a plan timed in frames) holds up to the model's 20 s; a music board up to the 16.04 s measured. */
  readonly film?: unknown;
  readonly plan?: unknown;
}

/**
 * Validate a panel create or patch body.
 *
 * `require` is true on create, where beat and prompt must be present, and false
 * on patch, where an absent key means "leave it alone" -- the distinction the
 * shot routes already make between an omitted field and an empty one.
 */
export function validateStoryboardPanelInput(
  input: unknown,
  { require }: { require: boolean },
): string | null {
  if (!input || typeof input !== "object") return "Send a panel object.";
  const body = input as StoryboardPanelInputShape;

  if (require || body.beat !== undefined) {
    const error = textError(body.beat, "Beat", STORYBOARD_MAX_BEAT_CHARS);
    if (error) return error;
  }
  if (require || body.sketchPrompt !== undefined) {
    const error = textError(body.sketchPrompt, "Sketch prompt", STORYBOARD_MAX_SKETCH_PROMPT_CHARS);
    if (error) return error;
  }
  if (body.motion !== undefined) {
    /* Optional and clearable: an empty string is "no motion line", not an error. */
    if (typeof body.motion !== "string") return "Motion must be text; send an empty string to clear it.";
    if (body.motion.length > STORYBOARD_MAX_MOTION_CHARS) {
      return `Motion is ${body.motion.length} characters; the limit is ${STORYBOARD_MAX_MOTION_CHARS}.`;
    }
  }
  if (body.sceneNumber !== undefined) {
    if (typeof body.sceneNumber !== "number" || !Number.isInteger(body.sceneNumber) || body.sceneNumber < 1) {
      return "Scene number must be a whole number of 1 or more.";
    }
  }
  if (body.camera !== undefined && !isStoryboardCameraMoveId(body.camera)) {
    return "That camera move is not one this board offers.";
  }
  if (body.cameraDestination !== undefined) {
    /* Optional and clearable, exactly like `motion` above. */
    if (typeof body.cameraDestination !== "string") {
      return "Camera destination must be text; send an empty string to clear it.";
    }
    /*
     * The refusal is the feature. §8bo measured a relational destination being
     * rendered as an object that satisfies it — a man standing in an aperture
     * cut into the ceiling, two seeds — so this rejects at the write rather than
     * quietly dropping later, and the producer gets the reason.
     */
    const destinationError = validateStoryboardCameraDestination(body.cameraDestination);
    if (destinationError) return destinationError;
  }
  if (body.castExcluded !== undefined && typeof body.castExcluded !== "boolean") {
    return "Nobody-in-this-panel must be true or false.";
  }
  if (body.seed !== undefined) {
    const error = validateStoryboardSeed(body.seed);
    if (error) return error;
  }
  if (body.holdSeconds !== undefined) {
    const film = body.film !== undefined || (!!body.plan && typeof body.plan === "object" && (body.plan as { timing?: unknown }).timing === "frames");
    const error = validateStoryboardPanelHoldSeconds(body.holdSeconds, film);
    if (error) return error;
  }
  if (body.subjectPlacement !== undefined && !isStoryboardSubjectPlacement(body.subjectPlacement)) {
    return "subjectPlacement must be one of the board's placements.";
  }
  if (body.subjectPosture !== undefined && !isStoryboardSubjectPosture(body.subjectPosture)) {
    return "subjectPosture must be one of the board's postures.";
  }
  if (body.shotSize !== undefined && !isStoryboardShotSize(body.shotSize)) {
    return "That shot size is not one this board offers.";
  }
  if (body.subjectArrows !== undefined) {
    const error = validateStoryboardSubjectArrows(body.subjectArrows);
    if (error) return error;
  }
  return null;
}
