/**
 * THE DIRECTOR PROPOSES, THE ARTIST ACCEPTS, PER PANEL (#156).
 *
 * The DP pass and the hue reviser read the board on the brain and used to write
 * every panel they changed straight away. They now PROPOSE: the brain's answer
 * comes back with the panel's words as they were read, the artist ticks the
 * panels to change, and only those are written. This module owns the half the
 * two passes share: reading the request, and the write itself.
 *
 * The write re-judges every accepted change against the panel AS STORED, under
 * the store lock, immediately before writing it (`updateStoryboardPanel`'s
 * precondition). A panel edited since the read is refused, not overwritten; a
 * submitted value the pass itself would have refused is refused here too, so an
 * accept can never write what a proposal could not have contained. Each panel
 * stands alone: one refusal writes nothing to that panel and stops no other.
 *
 * A planning write only: no brain call, no ComfyUI prompt, no GPU slot, no
 * receipt. The scoped active-job check stays the store's own (a panel mid-sketch
 * is refused by name); no maintenance wrapper, as the panel PATCH route explains.
 */
import {
  getProject,
  updateStoryboardPanel,
  type StoryboardPanelPatch,
} from "@/lib/projects/store";
import { STORYBOARD_MAX_PANELS, type StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";

/** One accepted change that was not written, and why, in the artist's terms. */
export interface PanelRevisionRefusal {
  readonly panelId: string;
  readonly beat: string;
  readonly sceneNumber: number | null;
  readonly reason: string;
}

export interface PanelRevisionApplyOutcome<Applied> {
  readonly outcome: "applied" | "no-project" | "no-board";
  readonly applied: readonly Applied[];
  readonly refused: readonly PanelRevisionRefusal[];
}

export const PANEL_REVISION_GONE = "the panel is gone.";

export interface PanelRevisionRules<Submission, Applied> {
  /** The exact values to write. Only ever written after `refusal` passed on the stored panel. */
  readonly patch: (change: Submission) => StoryboardPanelPatch;
  /** Stale or invalid against the panel as stored, judged under the store lock; null when it may be written. */
  readonly refusal: (panel: StoryboardPanelV1, change: Submission) => string | null;
  readonly applied: (before: StoryboardPanelV1, written: StoryboardPanelV1, change: Submission) => Applied;
}

export async function applyPanelRevisions<Submission extends { readonly panelId: string; readonly beat?: string; readonly sceneNumber?: number }, Applied>(
  projectId: string,
  changes: readonly Submission[],
  rules: PanelRevisionRules<Submission, Applied>,
): Promise<PanelRevisionApplyOutcome<Applied>> {
  const project = await getProject(projectId);
  const outcome = !project ? "no-project" : !project.storyboardBoard ? "no-board" : "applied";
  const known = new Map((project?.storyboardBoard?.panels ?? []).map((panel) => [panel.id, panel]));
  const applied: Applied[] = [];
  const refused: PanelRevisionRefusal[] = [];
  const refuse = (change: Submission, reason: string, panel: StoryboardPanelV1 | null) => {
    const label = panel ?? known.get(change.panelId) ?? null;
    refused.push({ panelId: change.panelId, beat: label?.beat ?? change.beat ?? "A panel", sceneNumber: label?.sceneNumber ?? change.sceneNumber ?? null, reason });
  };
  if (outcome !== "applied") {
    for (const change of changes) refuse(change, PANEL_REVISION_GONE, null);
    return { outcome, applied, refused };
  }
  for (const change of changes) {
    const seen: { panel: StoryboardPanelV1 | null } = { panel: null };
    try {
      const written = await updateStoryboardPanel(projectId, change.panelId, rules.patch(change), {
        precondition: (panel) => {
          seen.panel = panel;
          return rules.refusal(panel, change);
        },
      });
      if (!written || !seen.panel) refuse(change, PANEL_REVISION_GONE, null);
      else applied.push(rules.applied(seen.panel, written, change));
    } catch (cause) {
      refuse(change, cause instanceof Error ? cause.message : String(cause), seen.panel);
    }
  }
  return { outcome, applied, refused };
}

/* -------------------------------------------------------------------------- *
 * The request. Strict: a malformed body is a 400, never a guess.
 * -------------------------------------------------------------------------- */

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The pass routes' body. No body or `{}` is the pass as it always was, writing
 * what it verified (the walk scripts); `{ "mode": "preview" }` runs the brain
 * and writes nothing. Anything else is refused.
 */
export async function readPanelRevisionMode(request: Request): Promise<{ readonly mode: "write" | "preview" } | { readonly error: string }> {
  const text = await request.text().catch(() => "");
  if (text.trim().length === 0) return { mode: "write" };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: "Send a JSON object: {} to run the pass, or { \"mode\": \"preview\" } to see its changes first." };
  }
  if (!isPlainObject(body)) return { error: "Send a JSON object: {} to run the pass, or { \"mode\": \"preview\" } to see its changes first." };
  const extra = Object.keys(body).filter((key) => key !== "mode");
  if (extra.length > 0) return { error: `Unexpected field ${JSON.stringify(extra[0])}; only "mode" is read.` };
  if (body.mode === undefined) return { mode: "write" };
  if (body.mode === "preview") return { mode: "preview" };
  return { error: "mode must be \"preview\", or leave it out to run the pass." };
}

/**
 * `{ changes: [...] }`, each entry a plain object naming its panel once and
 * carrying only `allowed` keys; `entry` checks the kind's own shape. The values'
 * MEANING (a real camera move, a hue-free rewrite) is not judged here: that is
 * the write's refusal, per panel, against the panel as stored.
 */
export function readPanelRevisionChanges(
  body: unknown,
  allowed: readonly string[],
  entry: (change: Record<string, unknown>, position: number) => string | null,
): { readonly changes: readonly Record<string, unknown>[] } | { readonly error: string } {
  if (!isPlainObject(body)) return { error: "Send { \"changes\": [...] }." };
  const extra = Object.keys(body).filter((key) => key !== "changes");
  if (extra.length > 0) return { error: `Unexpected field ${JSON.stringify(extra[0])}; only "changes" is read.` };
  const list = body.changes;
  if (!Array.isArray(list) || list.length === 0) return { error: "changes must be a list of at least one accepted change." };
  if (list.length > STORYBOARD_MAX_PANELS) return { error: `A board holds at most ${STORYBOARD_MAX_PANELS} panels; ${list.length} changes were sent.` };
  const panels = new Set<string>();
  for (const [index, change] of list.entries()) {
    const position = index + 1;
    if (!isPlainObject(change)) return { error: `Change ${position} is not an object.` };
    const unknown = Object.keys(change).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) return { error: `Change ${position} has an unexpected field ${JSON.stringify(unknown[0])}.` };
    if (typeof change.panelId !== "string" || change.panelId.trim().length === 0) return { error: `Change ${position} needs a panelId.` };
    if (panels.has(change.panelId)) return { error: `Change ${position} names a panel already in this list; send one change per panel.` };
    panels.add(change.panelId);
    const invalid = entry(change, position);
    if (invalid) return { error: invalid };
  }
  return { changes: list as Record<string, unknown>[] };
}
