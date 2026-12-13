import { hueRevisionMessages, extractJson } from "@/lib/brain/prompts";
import { pooled } from "@/lib/brain/pooled";
import { getProject } from "@/lib/projects/store";
import {
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  STORYBOARD_MONOCHROME_MEDIA,
  storyboardBoardSketchMedium,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import { storyboardCameraWordsIn, storyboardHueWordsIn } from "@/lib/projects/storyboard-style-contract";
import { applyPanelRevisions, readPanelRevisionChanges, type PanelRevisionApplyOutcome } from "./panel-revision";

/**
 * THE HUE REVISION (#128 step 4, the reviser's first job; 2026-09-04).
 *
 * A panel's picture words become the sketch prompt, and on a monochrome
 * medium a hue word in them is the largest measured pull away from the
 * drawing (_00010_ against _00011_). The writer's brief forbids hue and a 4B
 * writer names it anyway; the generate pass REPORTS it, as the camera note
 * is reported, and this pass is the retake: one panel at a time, the hues
 * named, the answer verified by the same finder that raised the note, one
 * retake per miss, never the piece. A colour board is not revised: there the
 * hue renders.
 *
 * PROPOSE, THEN ACCEPT (#156). `proposeHueRevision` writes nothing: each
 * verified rewrite comes back beside the words it would replace. The artist
 * accepts panels one by one and `applyHueRevisions` writes those through
 * `updateStoryboardPanel`, the same scoped write the panel editor takes (a
 * panel mid-sketch is refused by name and the sketch's source SHA moves with
 * the words) -- after judging, under the store lock, that the panel still holds
 * the words the rewrite was made from and that the rewrite still passes
 * `parseHueRevision`. `runHueRevision` is both, for callers that ask the pass
 * to write what it verified.
 */
export const HUE_REVISION_MAX_ATTEMPTS = 2;
/** A rewrite shorter than this share of the original gutted the panel rather than revising it. */
export const HUE_REVISION_MIN_LENGTH_RATIO = 0.6;

export interface HueRevisionChange {
  readonly panelId: string;
  readonly sceneNumber: number;
  readonly beat: string;
  readonly hues: readonly string[];
  readonly before: string;
  readonly after: string;
  readonly attempts: number;
}

export interface HueRevisionRefusal {
  readonly what: string;
  readonly reason: string;
}

type PanelIn = Pick<StoryboardPanelV1, "id" | "sceneNumber" | "beat" | "sketchPrompt">;

/** The reviser's answer for one panel, accepted only when it is a real, hue-free revision. */
export function parseHueRevision(raw: unknown, panel: PanelIn): { readonly sketchPrompt: string } | { readonly refused: string } {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const text = typeof value?.sketchPrompt === "string" ? value.sketchPrompt.trim().replace(/\s+/g, " ") : "";
  if (!text) return { refused: "no picture words came back" };
  if (text.length > STORYBOARD_MAX_SKETCH_PROMPT_CHARS) return { refused: `${text.length} characters, over the panel's ceiling of ${STORYBOARD_MAX_SKETCH_PROMPT_CHARS}` };
  const before = panel.sketchPrompt.trim().replace(/\s+/g, " ");
  if (text === before) return { refused: "unchanged" };
  if (text.length < Math.floor(before.length * HUE_REVISION_MIN_LENGTH_RATIO)) return { refused: `${text.length} characters against ${before.length}: the panel was gutted, not revised` };
  const hues = storyboardHueWordsIn(text);
  if (hues.length) return { refused: `still names a hue (${hues.slice(0, 3).join(", ")})` };
  const camera = storyboardCameraWordsIn(text);
  if (camera.length) return { refused: `names the camera (${camera.slice(0, 2).join(", ")})` };
  return { sketchPrompt: text };
}

export interface HueRevisionProposal {
  readonly outcome: "proposed" | "clean" | "not-monochrome" | "no-project" | "no-board" | "no-panels";
  readonly read: number;
  /** Nothing here is written. Each change carries the words it would replace. */
  readonly changes: readonly HueRevisionChange[];
  readonly notes: readonly string[];
  readonly refused: readonly HueRevisionRefusal[];
}

export interface HueRevisionOutcome {
  readonly outcome: "revised" | "clean" | "not-monochrome" | "no-project" | "no-board" | "no-panels";
  readonly read: number;
  readonly revised: readonly HueRevisionChange[];
  readonly notes: readonly string[];
  readonly refused: readonly HueRevisionRefusal[];
}

export interface HueRevisionDependencies {
  readonly chat: (messages: ReturnType<typeof hueRevisionMessages>, sceneNumber?: number) => Promise<string>;
}

/** One brain call per panel that names a hue, one retake per miss, each answer verified. WRITES NOTHING. */
export async function proposeHueRevision(input: { readonly projectId: string }, deps: HueRevisionDependencies): Promise<HueRevisionProposal> {
  const empty = (outcome: HueRevisionProposal["outcome"], read = 0): HueRevisionProposal => ({ outcome, read, changes: [], notes: [], refused: [] });
  const project = await getProject(input.projectId);
  if (!project) return empty("no-project");
  const board = project.storyboardBoard;
  if (!board) return empty("no-board");
  const panels = [...board.panels].sort((a, b) => a.order - b.order);
  if (panels.length === 0) return empty("no-panels");
  if (!STORYBOARD_MONOCHROME_MEDIA.has(storyboardBoardSketchMedium(board))) return empty("not-monochrome", panels.length);
  const targets = panels.map((panel) => ({ panel, hues: storyboardHueWordsIn(panel.sketchPrompt) })).filter((entry) => entry.hues.length > 0);
  if (targets.length === 0) return empty("clean", panels.length);
  const refused: HueRevisionRefusal[] = [];
  const notes: string[] = [];
  const settled = await pooled(targets.map(({ panel, hues }) => async (): Promise<HueRevisionChange | null> => {
    let last = "";
    for (let attempt = 1; attempt <= HUE_REVISION_MAX_ATTEMPTS; attempt += 1) {
      const reply = await deps.chat(hueRevisionMessages({ beat: panel.beat, sketchPrompt: panel.sketchPrompt, hues, maxChars: STORYBOARD_MAX_SKETCH_PROMPT_CHARS }), panel.sceneNumber);
      const parsed = parseHueRevision(extractJson<Record<string, unknown>>(reply), panel);
      if ("sketchPrompt" in parsed) return { panelId: panel.id, sceneNumber: panel.sceneNumber, beat: panel.beat, hues, before: panel.sketchPrompt, after: parsed.sketchPrompt, attempts: attempt };
      last = parsed.refused;
    }
    refused.push({ what: `${panel.beat} picture words`, reason: `${last}, after ${HUE_REVISION_MAX_ATTEMPTS} attempts; the panel keeps its words` });
    return null;
  }));
  const changes: HueRevisionChange[] = [];
  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      notes.push(`${targets[index].panel.beat}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
      return;
    }
    if (result.value) changes.push(result.value);
  });
  return { outcome: "proposed", read: panels.length, changes, notes, refused };
}

/** An accepted rewrite as the artist sends it back: the panel, the words it was made from, the words to write. */
export interface HueRevisionSubmission {
  readonly panelId: string;
  readonly before: string;
  readonly after: string;
  /** Labels only, used when the panel cannot be read. */
  readonly beat?: string;
  readonly sceneNumber?: number;
}

/** A written rewrite. `hues` are the colour words the replaced words named, found again on the server. */
export interface HueRevisionApplied {
  readonly panelId: string;
  readonly sceneNumber: number;
  readonly beat: string;
  readonly hues: readonly string[];
  readonly before: string;
  readonly after: string;
}

/** Stale, then the reviser's own verification, against the panel as stored. */
export function hueRevisionRefusal(panel: PanelIn, change: Pick<HueRevisionSubmission, "before" | "after">): string | null {
  if (panel.sketchPrompt !== change.before) return "its picture words changed after the reviser read them, so the panel keeps its current words. Ask the reviser again to see a fresh proposal.";
  const parsed = parseHueRevision({ sketchPrompt: change.after }, panel);
  if ("refused" in parsed) return `the rewrite was refused: ${parsed.refused}.`;
  if (parsed.sketchPrompt !== change.after) return "the rewrite carries stray spacing, so it is not the text as shown.";
  return null;
}

export type HueApplyOutcome = PanelRevisionApplyOutcome<HueRevisionApplied>;

export function applyHueRevisions(projectId: string, changes: readonly HueRevisionSubmission[]): Promise<HueApplyOutcome> {
  return applyPanelRevisions(projectId, changes, {
    patch: (change) => ({ sketchPrompt: change.after }),
    refusal: hueRevisionRefusal,
    applied: (before, written) => ({
      panelId: written.id,
      sceneNumber: written.sceneNumber,
      beat: written.beat,
      hues: storyboardHueWordsIn(before.sketchPrompt),
      before: before.sketchPrompt,
      after: written.sketchPrompt,
    }),
  });
}

/** The apply route's body: `{ changes: [{ panelId, before, after }] }`, shape only. */
export function parseHueApplyBody(body: unknown): { readonly changes: readonly HueRevisionSubmission[] } | { readonly error: string } {
  const read = readPanelRevisionChanges(body, ["panelId", "before", "after"], (change, position) => (
    typeof change.before !== "string" || typeof change.after !== "string"
      ? `Change ${position} needs before and after as text: the words read and the rewrite shown.`
      : null
  ));
  return "error" in read ? read : { changes: read.changes as unknown as readonly HueRevisionSubmission[] };
}

/** The pass as it always ran for callers that ask it to write: propose, then accept every verified rewrite through the same judged write. */
export async function runHueRevision(input: { readonly projectId: string }, deps: HueRevisionDependencies): Promise<HueRevisionOutcome> {
  const proposal = await proposeHueRevision(input, deps);
  if (proposal.outcome !== "proposed") return { outcome: proposal.outcome, read: proposal.read, revised: [], notes: [...proposal.notes], refused: [...proposal.refused] };
  const accepted = await applyHueRevisions(input.projectId, proposal.changes);
  const written = new Set(accepted.applied.map((change) => change.panelId));
  return {
    outcome: "revised",
    read: proposal.read,
    revised: proposal.changes.filter((change) => written.has(change.panelId)),
    notes: [...proposal.notes, ...accepted.refused.map((refusal) => `${refusal.beat}: ${refusal.reason}`)],
    refused: proposal.refused,
  };
}
