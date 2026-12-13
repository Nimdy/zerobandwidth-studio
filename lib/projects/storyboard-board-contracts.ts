import {
  STORYBOARD_MAX_PANELS,
  STORYBOARD_MAX_TITLE_CHARS,
  STORYBOARD_SHEET_FIELDS,
  STORYBOARD_SHEET_LIMITS,
  type StoryboardSheetV1,
  type StoryboardCameraMoveId,
  type StoryboardSubjectArrowV1,
  STORYBOARD_MIN_HOLD_SECONDS,
  isStoryboardShotSize,
  isStoryboardSubjectPlacement,
  isStoryboardSubjectPosture,
  type StoryboardShotSize,
  type StoryboardSubjectPlacement,
  type StoryboardSubjectPosture,
} from "./storyboard-board-types";
import { LTX25_MAX_SECONDS, LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS,
  isStoryboardStillFinishId,
} from "./storyboard-style-contract";

/**
 * What a browser may send to the board, and what it may never send.
 *
 * Client-safe on purpose: no `node:` import and no `server-only`, so the editor
 * can validate a field before spending a round trip on it and read exactly the
 * same rule the route enforces. The server still validates -- the client is not
 * the guard -- but there is only ONE rule, so the two cannot drift.
 */

/**
 * The patch shape, declared here rather than imported from `store.ts`.
 *
 * `store.ts` pulls in `server-only` transitively, and this module must stay
 * importable from a component. Duplicating a six-field TYPE costs nothing;
 * duplicating a VOCABULARY is the thing `storyboard-board-types.ts` forbids, and
 * this is not one -- the camera ids and every cap are still imported from the
 * single source above.
 */
export interface StoryboardPanelEdit {
  /** One bit: nobody is cast in this panel. See STORYBOARD_PANEL_EDIT_FIELDS. */
  castExcluded?: boolean;
  beat?: string;
  sketchPrompt?: string;
  /** The motion line (#110); an empty string clears it. */
  motion?: string;
  sceneNumber?: number;
  camera?: StoryboardCameraMoveId;
  seed?: number;
  holdSeconds?: number;
  shotSize?: StoryboardShotSize;
  subjectPlacement?: StoryboardSubjectPlacement;
  subjectPosture?: StoryboardSubjectPosture;
  subjectArrows?: readonly StoryboardSubjectArrowV1[];
  /**
   * What the camera ends on (§8bo); an empty string clears it. Validated by
   * `validateStoryboardPanelInput` — which never saw it while this key was
   * missing from `STORYBOARD_PANEL_EDIT_FIELDS`, because the picker below
   * drops unlisted keys BEFORE validation (wire-through audit 2026-09-22).
   */
  cameraDestination?: string;
}

/**
 * The only keys a browser may write.
 *
 * `order` is DELIBERATELY ABSENT even though it is producer-facing: reordering
 * has its own route and its own permutation check, and letting PATCH set an
 * order would let a client create the duplicate the reorder route exists to
 * prevent. Render state (`art`, `artRunId`, `lastRunId`, `renderError`) is
 * absent for the reason `pickShotEdit` gives: a browser must not be able to
 * fabricate the record of a Run.
 *
 * `plan` is absent for the same reason (design §7.4): it records what the
 * Director composed a panel FROM, and the board checks trust its claims only
 * while the words still hash to `plan.composedSha256`. A browser that could
 * write it could forge that record; `replaceStoryboardSection` is its only
 * writer.
 */
export const STORYBOARD_PANEL_EDIT_FIELDS = [
  "beat",
  "sketchPrompt",
  "motion",
  "sceneNumber",
  "camera",
  "seed",
  "holdSeconds",
  "shotSize",
  "subjectPlacement",
  "subjectPosture",
  "subjectArrows",
  /* Where the camera ends (§8bo). Missing from this list, the route validated
   * nothing and stored nothing while every unit test around it stayed green:
   * `pickStoryboardPanelEdit` runs first and keeps only what is named here. */
  "cameraDestination",
  /* One bit: nobody is cast in this panel, whatever the scene band declares
   * and whatever its own words name. It changes the BUILT shot, not the
   * sketch, so it needs no active-run guard. */
  "castExcluded",
] as const;

/** Keep only public-editable keys from an arbitrary body. */
export function pickStoryboardPanelEdit(
  body: Record<string, unknown>,
): StoryboardPanelEdit {
  const out: Record<string, unknown> = {};
  for (const key of STORYBOARD_PANEL_EDIT_FIELDS) {
    if (Object.hasOwn(body, key)) out[key] = body[key];
  }
  return out as StoryboardPanelEdit;
}

/**
 * A title the producer can read back.
 *
 * The store also trims, slices to the cap and falls back to "Storyboard". This
 * validates ANYWAY, because `validate.ts` records the rule that accepting a
 * field and silently substituting a different value is worse than rejecting it:
 * the 2xx reads as confirmation of what was sent. Refuse at the cap here, and
 * the store's slice becomes belt and braces that never fires.
 */
/**
 * THE SHEET'S TEXT (#110). Every field optional, every field text, each with
 * its own ceiling; an empty string clears a field. Unknown keys are dropped
 * by `pickStoryboardSheetEdit` before this sees them.
 */
export function validateStoryboardSheet(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "The sheet must be an object of text fields.";
  }
  const raw = value as Record<string, unknown>;
  const labels: Record<keyof typeof STORYBOARD_SHEET_LIMITS, string> = {
    synopsis: "Synopsis",
    mood: "Mood",
    sceneGoal: "Scene goal",
    validation: "Validation against story",
    handoff: "Handoff",
  };
  let touched = 0;
  for (const key of STORYBOARD_SHEET_FIELDS) {
    if (!Object.hasOwn(raw, key)) continue;
    touched += 1;
    const field = raw[key];
    if (typeof field !== "string") return `${labels[key]} must be text; send an empty string to clear it.`;
    if (field.length > STORYBOARD_SHEET_LIMITS[key]) {
      return `${labels[key]} is ${field.length} characters; the limit is ${STORYBOARD_SHEET_LIMITS[key]}.`;
    }
  }
  if (touched === 0) return "The sheet patch names none of its fields.";
  return null;
}

export function pickStoryboardSheetEdit(body: Record<string, unknown>): Partial<StoryboardSheetV1> {
  const out: Record<string, unknown> = {};
  for (const key of STORYBOARD_SHEET_FIELDS) {
    if (Object.hasOwn(body, key)) out[key] = body[key];
  }
  return out as Partial<StoryboardSheetV1>;
}

export function validateStoryboardBoardTitle(value: unknown): string | null {
  if (typeof value !== "string") return "Board title must be text.";
  if (value.trim().length === 0) return "Board title cannot be empty.";
  if (value.length > STORYBOARD_MAX_TITLE_CHARS) {
    return `Board title is ${value.length} characters; the limit is ${STORYBOARD_MAX_TITLE_CHARS}.`;
  }
  return null;
}

/**
 * A style contract the producer can read back, validated field by field.
 *
 * Same rule as the title above: the store also parses and caps, and this
 * validates ANYWAY, because a 2xx that silently stored something shorter than
 * what was sent reads as confirmation of what was sent.
 *
 * What is deliberately NOT validated here is the CONTENT -- colour in a sketch
 * field, negative phrasing, camera language. Those are advisories, not
 * refusals, and they live in `storyboard-style-contract.ts`. A producer is
 * allowed to write a contract this lane will handle badly; they are not
 * allowed to write one it cannot store.
 */
export function validateStoryboardBoardStyleContract(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    return "The style contract must be an object.";
  }
  const raw = value as Record<string, unknown>;
  const fields: readonly [string, string][] = [
    ["world", "World"],
    ["staging", "Staging"],
    ["light", "Light"],
    ["filmLook", "Film look"],
  ];
  for (const [key, label] of fields) {
    const field = raw[key];
    if (field === undefined || field === null) continue;
    if (typeof field !== "string") return `${label} must be text.`;
    if (field.length > STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS) {
      return `${label} is ${field.length} characters; the limit is ${STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS}.`;
    }
  }
  if (raw.finish !== undefined && raw.finish !== null && !isStoryboardStillFinishId(raw.finish)) {
    return "Finish must be one of the still finishes on the look, or unset.";
  }
  return null;
}

/**
 * How long a panel is held.
 *
 * The ceiling is the MEASURED take length, not a round number. A producer who
 * times a whole board around a 20-second hold would discover at admission that
 * the clip lane refuses it -- a refusal arriving long after the decision it
 * invalidates, which is the trap `LTX25_MEASURED_SAFE_SECONDS` exists to close.
 */
export function validateStoryboardPanelHoldSeconds(value: unknown, film = false): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "A panel hold must be a number of seconds.";
  }
  if (value < STORYBOARD_MIN_HOLD_SECONDS) {
    return `A panel hold of ${value}s is below the ${STORYBOARD_MIN_HOLD_SECONDS}s minimum.`;
  }
  /* A Film shot is timed in frames to the model's 20 s, which the Spark has rendered (§8dw) and its clip route admits. */
  if (film && value > LTX25_MAX_SECONDS) {
    return `A panel hold of ${value}s is longer than the longest take LTX 2.5 makes (${LTX25_MAX_SECONDS}s).`;
  }
  if (!film && value > LTX25_MEASURED_SAFE_SECONDS) {
    return (
      `A panel hold of ${value}s is longer than the longest take measured on this rig `
      + `(${LTX25_MEASURED_SAFE_SECONDS}s). The clip lane would refuse it at admission.`
    );
  }
  return null;
}

/**
 * The shape of a reorder request.
 *
 * Uniqueness and set-equality are NOT checked here: they need the board, which
 * only the store has. This checks what can be checked without it, so an
 * obviously malformed body is refused at the edge with a message about the
 * body rather than about the board.
 */
export function validateStoryboardPanelOrder(value: unknown): string | null {
  if (!Array.isArray(value)) return "The new panel order must be a list of panel ids.";
  if (value.length === 0) return "The new panel order cannot be empty.";
  if (value.length > STORYBOARD_MAX_PANELS) {
    return `A board holds at most ${STORYBOARD_MAX_PANELS} panels, so an order of ${value.length} cannot be one.`;
  }
  for (const [index, id] of value.entries()) {
    if (typeof id !== "string" || id.trim().length === 0) {
      return `Panel ${index + 1} in the new order is not a panel id.`;
    }
  }
  return null;
}
