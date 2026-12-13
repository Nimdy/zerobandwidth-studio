import "server-only";
import { negationRevisionMessages, extractJson } from "@/lib/brain/prompts";
import { pooled } from "@/lib/brain/pooled";
import { getProject } from "@/lib/projects/store";
import {
  STORYBOARD_MAX_MOTION_CHARS,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import {
  STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS,
  storyboardCameraWordsIn,
  storyboardNegationWordsIn,
} from "@/lib/projects/storyboard-style-contract";
import { applyPanelRevisions, readPanelRevisionChanges, type PanelRevisionApplyOutcome } from "./panel-revision";

/**
 * THE NEGATION RETAKE (2026-09-21) — the second half of §8bb.
 *
 * A negation in a positive prompt is, on this stack, simply the word, present.
 * At cfg 1 there is no negative channel, and node 1008 of the two-stage
 * template was proven dead BY RENDER, output pixel-identical filled or empty
 * (§8w, §8ad, §8ar). "no people" put a figure into a clean plate at the same
 * seed positive phrasing left empty.
 *
 * WHY A RETAKE AND NOT A BETTER BRIEF. Measured: one real brief driven end to
 * end gave SIX bound shot prompts and all six tripped this repo's advisories,
 * 18 hits. Adding the positive-phrasing rule to all seven brain prompts that
 * write such text took that to 12 — a third gone, and still every shot. The
 * piece was about silence, and the writer expresses absence by negating.
 *
 * This is the shape `hue-revision` already proved for exactly the same failure
 * ("the writer's brief forbids hue and a 4B writer names it anyway"): one call
 * per offending FIELD, one retake per miss, every answer verified by the same
 * finder that raised the note, and nothing written until the artist accepts.
 *
 * PER FIELD, not per panel, because the two are not alike: `sketchPrompt`
 * composes into the keyframe prompt and `motion` goes to the clip lane — the
 * one actually running at cfg 1, and the worse offender in the measurement
 * ("No movement", "not pulse", "No change").
 */

/** One retake per miss, then the field keeps its words. Same budget as the hue pass. */
export const NEGATION_REVISION_MAX_ATTEMPTS = 2;

/**
 * A rewrite shorter than this against the original was a gutting, not a retake.
 * Removing a negated clause legitimately shortens the text, so this sits lower
 * than the hue pass's 0.6: there the fault is a word swap, here it can be a
 * whole clause ("The sky above is deep black with no stars" -> "The sky above is
 * a deep unbroken black").
 */
export const NEGATION_REVISION_MIN_LENGTH_RATIO = 0.45;

/** The two panel fields that reach a render, with the words the producer sees. */
export const NEGATION_REVISION_FIELDS = Object.freeze([
  { key: "sketchPrompt", label: "picture words", maxChars: STORYBOARD_MAX_SKETCH_PROMPT_CHARS },
  { key: "motion", label: "motion", maxChars: STORYBOARD_MAX_MOTION_CHARS },
] as const);

export type NegationRevisionField = (typeof NEGATION_REVISION_FIELDS)[number]["key"];

/**
 * THE AMPLIFIER. These are BOARD-level, so one negation here composes into
 * EVERY shot the board builds — measured 2026-09-21, a single `staging` clause
 * reading "with no shadow" reached four of six bound prompts, and after the
 * panels were cleaned the style contract's own "no movement, no sound" was
 * still arriving in all six.
 *
 * PROPOSED ONLY. There is deliberately no apply route for these: the artist
 * already owns the style contract through its own editor and the board PATCH,
 * and this pass has no business writing the look of the piece behind them. The
 * rewrite comes back beside the words it would replace and they paste or
 * ignore it.
 */
export const NEGATION_REVISION_STYLE_FIELDS = Object.freeze([
  { key: "world", label: "world" },
  { key: "staging", label: "staging" },
  { key: "light", label: "light" },
  { key: "filmLook", label: "film look" },
] as const);

export type NegationRevisionStyleField = (typeof NEGATION_REVISION_STYLE_FIELDS)[number]["key"];

export interface NegationStyleChange {
  readonly field: NegationRevisionStyleField;
  readonly fieldLabel: string;
  readonly negations: readonly string[];
  readonly before: string;
  readonly after: string;
  readonly attempts: number;
}

type PanelIn = Pick<StoryboardPanelV1, "id" | "beat" | "sceneNumber" | "sketchPrompt" | "motion">;

export interface NegationRevisionChange {
  readonly panelId: string;
  readonly sceneNumber: number;
  readonly beat: string;
  readonly field: NegationRevisionField;
  readonly fieldLabel: string;
  readonly negations: readonly string[];
  readonly before: string;
  readonly after: string;
  readonly attempts: number;
}

export interface NegationRevisionRefusal {
  readonly what: string;
  readonly reason: string;
}

/** Verified against the SAME finder that raised the note. Never trusted. */
export function parseNegationRevision(
  raw: unknown,
  original: { readonly text: string; readonly maxChars: number },
): { readonly text: string } | { readonly refused: string } {
  const value = (raw as Record<string, unknown> | null)?.text;
  if (typeof value !== "string") return { refused: "no text came back" };
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return { refused: "empty" };
  if (text.length > original.maxChars) return { refused: `${text.length} characters, over the field's ceiling of ${original.maxChars}` };
  const before = original.text.trim().replace(/\s+/g, " ");
  if (text === before) return { refused: "unchanged" };
  if (text.length < Math.floor(before.length * NEGATION_REVISION_MIN_LENGTH_RATIO)) {
    return { refused: `${text.length} characters against ${before.length}: the field was gutted, not revised` };
  }
  const negations = storyboardNegationWordsIn(text);
  if (negations.length) return { refused: `still says what is not there (${negations.slice(0, 3).join(", ")})` };
  const camera = storyboardCameraWordsIn(text);
  if (camera.length) return { refused: `names the camera (${camera.slice(0, 2).join(", ")})` };
  return { text };
}

export interface NegationRevisionProposal {
  readonly outcome: "proposed" | "clean" | "no-project" | "no-board" | "no-panels";
  readonly read: number;
  /** Nothing here is written. Each change carries the words it would replace. */
  readonly changes: readonly NegationRevisionChange[];
  /**
   * Board-level rewrites, proposed and never written. One negation in these
   * reaches every shot, so they matter more than any single panel — and they
   * are the artist's look, so this pass only ever offers the words.
   */
  readonly styleChanges: readonly NegationStyleChange[];
  readonly notes: readonly string[];
  readonly refused: readonly NegationRevisionRefusal[];
}

export interface NegationRevisionDependencies {
  readonly chat: (messages: ReturnType<typeof negationRevisionMessages>, sceneNumber?: number) => Promise<string>;
}

/** Every panel field that says what is NOT there, with the words found. */
export function negationRevisionTargets(panels: readonly PanelIn[]) {
  return panels.flatMap((panel) =>
    NEGATION_REVISION_FIELDS.flatMap((field) => {
      const text = (panel[field.key] ?? "").trim();
      if (!text) return [];
      const negations = storyboardNegationWordsIn(text);
      return negations.length ? [{ panel, field, text, negations }] : [];
    }));
}

/** Style-contract fields that say what is NOT there. Board-level: one reaches every shot. */
export function negationStyleTargets(contract: Record<string, unknown> | null | undefined) {
  if (!contract) return [];
  return NEGATION_REVISION_STYLE_FIELDS.flatMap((field) => {
    const text = typeof contract[field.key] === "string" ? (contract[field.key] as string).trim() : "";
    if (!text) return [];
    const negations = storyboardNegationWordsIn(text);
    return negations.length ? [{ field, text, negations }] : [];
  });
}

/** One brain call per offending field, one retake per miss, each answer verified. WRITES NOTHING. */
export async function proposeNegationRevision(
  input: { readonly projectId: string },
  deps: NegationRevisionDependencies,
): Promise<NegationRevisionProposal> {
  const empty = (outcome: NegationRevisionProposal["outcome"], read = 0): NegationRevisionProposal =>
    ({ outcome, read, changes: [], styleChanges: [], notes: [], refused: [] });
  const project = await getProject(input.projectId);
  if (!project) return empty("no-project");
  const board = project.storyboardBoard;
  if (!board) return empty("no-board");
  const panels = [...board.panels].sort((a, b) => a.order - b.order);
  if (panels.length === 0) return empty("no-panels");
  const targets = negationRevisionTargets(panels);
  const styleTargets = negationStyleTargets(board.styleContract as unknown as Record<string, unknown> | null);
  if (targets.length === 0 && styleTargets.length === 0) return empty("clean", panels.length);

  const refused: NegationRevisionRefusal[] = [];
  const notes: string[] = [];
  const settled = await pooled(targets.map(({ panel, field, text, negations }) => async (): Promise<NegationRevisionChange | null> => {
    let last = "";
    for (let attempt = 1; attempt <= NEGATION_REVISION_MAX_ATTEMPTS; attempt += 1) {
      const reply = await deps.chat(
        negationRevisionMessages({ beat: panel.beat, field: field.label, text, negations, maxChars: field.maxChars }),
        panel.sceneNumber,
      );
      const parsed = parseNegationRevision(extractJson<Record<string, unknown>>(reply), { text, maxChars: field.maxChars });
      if ("text" in parsed) {
        return {
          panelId: panel.id, sceneNumber: panel.sceneNumber, beat: panel.beat,
          field: field.key, fieldLabel: field.label, negations,
          before: text, after: parsed.text, attempts: attempt,
        };
      }
      last = parsed.refused;
    }
    refused.push({
      what: `${panel.beat} ${field.label}`,
      reason: `${last}, after ${NEGATION_REVISION_MAX_ATTEMPTS} attempts; the field keeps its words`,
    });
    return null;
  }));

  /*
   * THE BOARD-LEVEL PASS. Run after the panels and returned separately, because
   * these are the artist's look: one negation here reaches every shot, which is
   * why it is worth proposing, and it is their piece, which is why nothing here
   * is ever written. `STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS` is the board PATCH's own
   * ceiling, so a proposal the artist pastes cannot be refused for length.
   */
  const styleChanges: NegationStyleChange[] = [];
  for (const { field, text, negations } of styleTargets) {
    let last = "";
    for (let attempt = 1; attempt <= NEGATION_REVISION_MAX_ATTEMPTS; attempt += 1) {
      let reply: string;
      try {
        reply = await deps.chat(
          negationRevisionMessages({ beat: `the board's ${field.label}`, field: field.label, text, negations, maxChars: STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS }),
        );
      } catch (error) {
        notes.push(`the board's ${field.label}: ${error instanceof Error ? error.message : String(error)}`);
        break;
      }
      const parsed = parseNegationRevision(extractJson<Record<string, unknown>>(reply), { text, maxChars: STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS });
      if ("text" in parsed) {
        styleChanges.push({ field: field.key, fieldLabel: field.label, negations, before: text, after: parsed.text, attempts: attempt });
        last = "";
        break;
      }
      last = parsed.refused;
    }
    if (last) {
      refused.push({
        what: `the board's ${field.label}`,
        reason: `${last}, after ${NEGATION_REVISION_MAX_ATTEMPTS} attempts; the look keeps its words`,
      });
    }
  }

  const changes: NegationRevisionChange[] = [];
  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      notes.push(`${targets[index].panel.beat}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
      return;
    }
    if (result.value) changes.push(result.value);
  });
  return { outcome: "proposed", read: panels.length, changes, styleChanges, notes, refused };
}

/** An accepted rewrite as the artist sends it back. */
export interface NegationRevisionSubmission {
  readonly panelId: string;
  readonly field: NegationRevisionField;
  readonly before: string;
  readonly after: string;
  /** Labels only, used when the panel cannot be read. */
  readonly beat?: string;
  readonly sceneNumber?: number;
}

export interface NegationRevisionApplied {
  readonly panelId: string;
  readonly sceneNumber: number;
  readonly beat: string;
  readonly field: NegationRevisionField;
  readonly negations: readonly string[];
  readonly before: string;
  readonly after: string;
}

/** Stale, then the reviser's own verification, against the panel as stored. */
export function negationRevisionRefusal(
  panel: PanelIn,
  change: Pick<NegationRevisionSubmission, "field" | "before" | "after">,
): string | null {
  const field = NEGATION_REVISION_FIELDS.find((entry) => entry.key === change.field);
  if (!field) return "that field cannot be revised.";
  if ((panel[change.field] ?? "") !== change.before) {
    return `its ${field.label} changed after the reviser read them, so the panel keeps its current words. Ask the reviser again to see a fresh proposal.`;
  }
  const parsed = parseNegationRevision({ text: change.after }, { text: change.before, maxChars: field.maxChars });
  if ("refused" in parsed) return `the rewrite was refused: ${parsed.refused}.`;
  if (parsed.text !== change.after) return "the rewrite carries stray spacing, so it is not the text as shown.";
  return null;
}

export type NegationApplyOutcome = PanelRevisionApplyOutcome<NegationRevisionApplied>;

export function applyNegationRevisions(
  projectId: string,
  changes: readonly NegationRevisionSubmission[],
): Promise<NegationApplyOutcome> {
  return applyPanelRevisions(projectId, changes, {
    patch: (change) => ({ [change.field]: change.after }),
    refusal: negationRevisionRefusal,
    applied: (before, written, change) => ({
      panelId: written.id,
      sceneNumber: written.sceneNumber,
      beat: written.beat,
      field: change.field,
      negations: storyboardNegationWordsIn(before[change.field] ?? ""),
      before: before[change.field] ?? "",
      after: written[change.field] ?? "",
    }),
  });
}

/** The apply route's body: `{ changes: [{ panelId, field, before, after }] }`, shape only. */
export function parseNegationApplyBody(
  body: unknown,
): { readonly changes: readonly NegationRevisionSubmission[] } | { readonly error: string } {
  const read = readPanelRevisionChanges(body, ["panelId", "field", "before", "after"], (change, position) => {
    if (typeof change.before !== "string" || typeof change.after !== "string") {
      return `Change ${position} needs before and after as text: the words read and the rewrite shown.`;
    }
    if (!NEGATION_REVISION_FIELDS.some((entry) => entry.key === change.field)) {
      return `Change ${position} needs a field of ${NEGATION_REVISION_FIELDS.map((entry) => entry.key).join(" or ")}.`;
    }
    return null;
  });
  return "error" in read ? read : { changes: read.changes as unknown as readonly NegationRevisionSubmission[] };
}
