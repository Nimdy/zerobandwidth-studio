/**
 * THE DP PASS: the director of photography reads one scene of the board
 * before it is drawn and may change two things per panel and nothing else --
 * the MOTION line and the CAMERA move. The picture words are the artist's and
 * the writer's; the DP does not touch them.
 *
 * The second of the writers' room roles (#128) under the script: a named
 * role, an input contract, an output schema, run per scene in parallel, the
 * gate the artist's. The rules it applies are the vendor's (LTX 2.5 prompting
 * guide, re-read 2026-09-02) and the board's own: a motion line is a sequence
 * of verbs that do something with a beginning and an end inside the hold,
 * emotion as physical cues; a camera serves the beat, never repeats on
 * consecutive panels, and a scene that is all static is a slideshow.
 *
 * PROPOSE, THEN ACCEPT (#156). `proposeDpPass` reads and writes nothing; each
 * change carries the panel's values as the DP read them. `applyDpChanges`
 * writes only the changes the artist accepted, each refused when the panel moved
 * since the read or when its values break the rules the DP's own answer is held
 * to -- one set of rules, `judgeDpMotion` / `judgeDpCamera` / `judgeDpArrows`,
 * read by the parse and by the write. `runDpPass` is both, for the callers that
 * still ask the pass to write what it verified.
 *
 * Pure apart from the injected brain call and the store reads and writes.
 */
import { dpPassMessages, extractJson } from "@/lib/brain/prompts";
import { pooled } from "@/lib/brain/pooled";
import { getProject } from "@/lib/projects/store";
import { listCharacters } from "@/lib/projects/character-store";
import {
  STORYBOARD_MAX_ARROW_NOTE_CHARS,
  STORYBOARD_MAX_SUBJECT_ARROWS,
  STORYBOARD_CAMERA_MOVES,
  STORYBOARD_MAX_MOTION_CHARS,
  isStoryboardCameraMoveId,
  storyboardCameraMove,
  validateStoryboardCameraDestination,
  STORYBOARD_MAX_CAMERA_DESTINATION_CHARS,
  storyboardBoardStyleContract,
  type StoryboardCameraMoveId,
  type StoryboardSubjectArrowV1,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import { treatmentCardContext } from "./treatment-card";
import { validateStoryboardSubjectArrows } from "./storyboard-panel-contract";
import {
  applyPanelRevisions,
  isPlainObject,
  readPanelRevisionChanges,
  type PanelRevisionApplyOutcome,
} from "./panel-revision";

export const DP_PASS_MIN_MOTION_WORDS = 8;
export const DP_PASS_MAX_MOTION_WORDS = 60;
/** A motion line that moves the camera is not a motion line; the camera field does that. */
const CAMERA_WORDS = /\b(camera|pans?|panning|zooms?|zooming|dolly|dollies|tracking shot|crane|tilts?|tilting|push(?:es)? in|pulls? back)\b/i;

/** The panel's DP fields exactly as the DP read them: what an accepted change is checked against before it is written. */
export interface DpPanelBefore {
  /** `panel.motion ?? ""`. */
  readonly motion: string;
  readonly camera: StoryboardCameraMoveId;
  readonly subjectArrows: readonly StoryboardSubjectArrowV1[];
  /** `panel.cameraDestination ?? ""`. */
  readonly cameraDestination: string;
}

export interface DpPassPanelChange {
  readonly panelId: string;
  readonly sceneNumber: number;
  readonly beat: string;
  readonly before: DpPanelBefore;
  /** Present only when the DP changed it. */
  readonly motion?: string;
  /** Present only when the DP changed it. */
  readonly camera?: StoryboardCameraMoveId;
  /**
   * WHAT THE CAMERA ENDS ON, in this scene's own furniture (§8bo).
   *
   * The DP is the only role positioned to write this: it reads `sceneSetting`
   * and each panel's `sketchPrompt`, and a generic registry cannot name this
   * room. Judged against the EFFECTIVE camera — the one the same answer may be
   * changing — because a destination is only meaningful for a move that takes
   * the frame off the subject.
   */
  readonly cameraDestination?: string;
  /**
   * THE RED ARROWS (owner, 2026-09-04): where the subject or an object moves
   * during the hold, drawn red on the sheet beside the camera's blue. The
   * sheet has drawn them since #110; nobody wrote them until the DP, whose
   * motion line is where the movement is decided. Present only when changed.
   */
  readonly subjectArrows?: readonly StoryboardSubjectArrowV1[];
  readonly note: string;
}

type PanelIn = Pick<StoryboardPanelV1, "id" | "order" | "sceneNumber" | "beat" | "sketchPrompt" | "motion" | "camera" | "shotSize" | "holdSeconds" | "cameraDestination"> & { readonly subjectArrows?: readonly StoryboardSubjectArrowV1[] };
type PanelDpFields = Pick<PanelIn, "motion" | "camera" | "subjectArrows" | "cameraDestination">;

/**
 * The DP's answer against the scene it read. An entry is matched by `index`
 * (the position the prompt numbered), else by position. A motion outside the
 * word window or carrying a camera word is refused and the old line stands;
 * an unknown camera id is refused the same way. Only CHANGES come back.
 */
export interface DpPassRefusal {
  readonly what: string;
  readonly reason: string;
}

/* -------------------------------------------------------------------------- *
 * THE RULES, one copy. The parse judges the brain's answer with them; the
 * write judges an accepted change with them again against the stored panel.
 * -------------------------------------------------------------------------- */

export type DpJudgement<T> = { readonly change: T } | { readonly unchanged: true } | { readonly refused: string };

export function judgeDpMotion(motion: string, panel: PanelDpFields): DpJudgement<string> {
  if (motion === (panel.motion ?? "").trim()) return { unchanged: true };
  const words = motion.split(/\s+/).filter(Boolean).length;
  if (words < DP_PASS_MIN_MOTION_WORDS) return { refused: `${words} words, under the floor of ${DP_PASS_MIN_MOTION_WORDS}` };
  if (words > DP_PASS_MAX_MOTION_WORDS) return { refused: `${words} words, over the ceiling of ${DP_PASS_MAX_MOTION_WORDS}` };
  /* The parse cuts to the ceiling before judging; a submitted line is never cut, it is refused. */
  if (motion.length > STORYBOARD_MAX_MOTION_CHARS) return { refused: `${motion.length} characters, over the panel's ceiling of ${STORYBOARD_MAX_MOTION_CHARS}` };
  /* The store trims what it writes; a line that would not survive that as sent is not the line that was accepted. */
  if (motion !== motion.trim().replace(/\s+/g, " ")) return { refused: "carries stray spacing, so it is not the line as shown" };
  if (CAMERA_WORDS.test(motion)) return { refused: "carries a camera word; the camera field moves the camera" };
  return { change: motion };
}

export function judgeDpCamera(camera: string, panel: PanelDpFields): DpJudgement<StoryboardCameraMoveId> {
  if (camera === panel.camera) return { unchanged: true };
  if (!isStoryboardCameraMoveId(camera)) return { refused: `"${camera.slice(0, 40)}" is not a move in the vocabulary` };
  return { change: camera };
}

/**
 * WHAT THE CAMERA ENDS ON, judged against the move it will actually run.
 *
 * `effectiveCamera` is the move AFTER this same answer's camera change, not the
 * panel's stored one: a DP that switches a panel to `tilt-up` and names the
 * ceiling in one answer is doing the right thing, and judging the destination
 * against the OLD move would refuse it for belonging to a move that is being
 * replaced.
 *
 * Two refusals, both measured. A move with no `destinationTemplate` ends on the
 * subject and its surroundings — §8ap measured those executing as written — so a
 * destination there would be silently dropped by the composer, and silent drops
 * are how a producer ends up believing a dial exists. And a relational phrase is
 * refused outright because §8bo measured the model rendering one as an object
 * that satisfies it, holding a man in a hole in the ceiling for the whole take.
 */
export function judgeDpCameraDestination(
  destination: string,
  panel: PanelDpFields,
  effectiveCamera: StoryboardCameraMoveId,
): DpJudgement<string> {
  const text = destination.trim().replace(/\s+/g, " ");
  if (text === (panel.cameraDestination ?? "").trim()) return { unchanged: true };
  if (text.length === 0) return { change: "" };
  if (!storyboardCameraMove(effectiveCamera).destinationTemplate) {
    return { refused: `"${effectiveCamera}" ends on the subject and takes no destination` };
  }
  const invalid = validateStoryboardCameraDestination(text);
  if (invalid) return { refused: invalid };
  return { change: text };
}

/** Arrows in a comparable form: geometry and note, and the id only when asked (a stale check is exact; a "did the DP change it" check is not). */
function arrowsKey(arrows: readonly unknown[], withIds: boolean): string {
  const point = (value: unknown) => (isPlainObject(value) ? [value.x ?? null, value.y ?? null] : [null, null]);
  return JSON.stringify(arrows.map((raw) => {
    const arrow = isPlainObject(raw) ? raw : {};
    return [withIds ? arrow.id ?? null : null, ...point(arrow.from), ...point(arrow.to), arrow.note ?? ""];
  }));
}

export function judgeDpArrows(arrows: readonly unknown[], panel: PanelDpFields): DpJudgement<readonly StoryboardSubjectArrowV1[]> {
  const invalid = validateStoryboardSubjectArrows(arrows);
  if (invalid) return { refused: invalid };
  if (arrowsKey(arrows, false) === arrowsKey(panel.subjectArrows ?? [], false)) return { unchanged: true };
  return { change: arrows as readonly StoryboardSubjectArrowV1[] };
}

/** `refused`, when given, collects every answer the parse would not apply, with the reason: the pass record reads it. */
export function parseDpPass(raw: unknown, panels: readonly PanelIn[], refused?: DpPassRefusal[]): DpPassPanelChange[] {
  const refuse = (what: string, reason: string) => refused?.push({ what, reason });
  if (!raw || typeof raw !== "object") { refuse("the answer", "not an object"); return []; }
  const list = (raw as { panels?: unknown }).panels;
  if (!Array.isArray(list)) { refuse("the answer", "no panels list"); return []; }
  const changes: DpPassPanelChange[] = [];
  list.forEach((entry, position) => {
    if (!entry || typeof entry !== "object") { refuse(`entry ${position + 1}`, "not an object"); return; }
    const value = entry as Record<string, unknown>;
    const index = typeof value.index === "number" && Number.isInteger(value.index) ? value.index - 1 : position;
    const panel = panels[index];
    if (!panel) { refuse(`entry ${position + 1}`, `index ${index + 1} is not a panel of this scene`); return; }
    const note = typeof value.note === "string" ? value.note.trim().replace(/\s+/g, " ").slice(0, 200) : "";
    const change: { motion?: string; camera?: StoryboardCameraMoveId; cameraDestination?: string; subjectArrows?: readonly StoryboardSubjectArrowV1[] } = {};
    if (typeof value.motion === "string") {
      const judged = judgeDpMotion(value.motion.trim().replace(/\s+/g, " ").slice(0, STORYBOARD_MAX_MOTION_CHARS).trim(), panel);
      if ("refused" in judged) refuse(`${panel.beat} motion`, judged.refused);
      else if ("change" in judged) change.motion = judged.change;
    }
    if (typeof value.camera === "string") {
      const judged = judgeDpCamera(value.camera, panel);
      if ("refused" in judged) refuse(`${panel.beat} camera`, judged.refused);
      else if ("change" in judged) change.camera = judged.change;
    }
    /*
     * AFTER the camera, and judged against the move this same answer leaves in
     * place. A DP that switches a panel to `tilt-up` and names the ceiling in
     * one answer is doing exactly what §8bo asks for.
     */
    if (typeof value.cameraDestination === "string") {
      const effectiveCamera = change.camera ?? panel.camera;
      const judged = judgeDpCameraDestination(
        value.cameraDestination.slice(0, STORYBOARD_MAX_CAMERA_DESTINATION_CHARS + 1),
        panel,
        effectiveCamera,
      );
      if ("refused" in judged) refuse(`${panel.beat} camera destination`, judged.refused);
      else if ("change" in judged) change.cameraDestination = judged.change;
    }
    if (Array.isArray(value.arrows)) {
      /* {fromX, fromY, toX, toY, note} in the panel's own frame, 0..1; the panel contract judges the rest */
      const arrows = value.arrows.slice(0, STORYBOARD_MAX_SUBJECT_ARROWS + 1).map((raw, n) => {
        const arrow = (raw ?? {}) as Record<string, unknown>;
        const num = (key: string) => (typeof arrow[key] === "number" ? Math.round((arrow[key] as number) * 1000) / 1000 : Number.NaN);
        return {
          id: `dp-${index + 1}-${n + 1}`,
          from: { x: num("fromX"), y: num("fromY") },
          to: { x: num("toX"), y: num("toY") },
          note: typeof arrow.note === "string" ? arrow.note.trim().replace(/\s+/g, " ").slice(0, STORYBOARD_MAX_ARROW_NOTE_CHARS) : "",
        };
      });
      const judged = judgeDpArrows(arrows, panel);
      if ("refused" in judged) refuse(`${panel.beat} arrows`, judged.refused);
      else if ("change" in judged) change.subjectArrows = judged.change;
    }
    if (change.motion === undefined && change.camera === undefined
      && change.cameraDestination === undefined && change.subjectArrows === undefined) return;
    /* One proposal per panel: a second answer for it would be refused as stale the moment the first was accepted. */
    if (changes.some((earlier) => earlier.panelId === panel.id)) { refuse(`${panel.beat}`, "answered twice; the first answer stands"); return; }
    const before: DpPanelBefore = {
      motion: panel.motion ?? "", camera: panel.camera,
      subjectArrows: panel.subjectArrows ?? [],
      cameraDestination: panel.cameraDestination ?? "",
    };
    changes.push({ panelId: panel.id, sceneNumber: panel.sceneNumber, beat: panel.beat, before, ...change, note });
  });
  return changes;
}

export interface DpPassProposal {
  readonly outcome: "read" | "no-project" | "no-board" | "no-panels";
  readonly read: number;
  /** Nothing here is written. Each change carries the panel's values as read. */
  readonly changes: readonly DpPassPanelChange[];
  readonly notes: readonly string[];
  /** Every answer the parse would not propose, with the reason (the pass record). */
  readonly refused: readonly DpPassRefusal[];
}

export interface DpPassOutcome {
  readonly outcome: "read" | "no-project" | "no-board" | "no-panels";
  readonly read: number;
  readonly changed: readonly DpPassPanelChange[];
  readonly notes: readonly string[];
  /** Every answer the parse would not apply, with the reason (the pass record). */
  readonly refused: readonly DpPassRefusal[];
}

export interface DpPassDependencies {
  /** The brain call; `sceneNumber` lets a pass record file the call under its scene. */
  readonly chat: (messages: ReturnType<typeof dpPassMessages>, sceneNumber?: number) => Promise<string>;
}

/**
 * Every scene, in parallel (the local brain batches across its slots), each
 * failure its own note and never the pass's. WRITES NOTHING: the changes are a
 * proposal for the artist to accept panel by panel.
 */
export async function proposeDpPass(input: { readonly projectId: string }, deps: DpPassDependencies): Promise<DpPassProposal> {
  const project = await getProject(input.projectId);
  if (!project) return { outcome: "no-project", read: 0, changes: [], notes: [], refused: [] };
  const board = project.storyboardBoard;
  if (!board) return { outcome: "no-board", read: 0, changes: [], notes: [], refused: [] };
  const panels = [...board.panels].sort((a, b) => a.order - b.order);
  if (panels.length === 0) return { outcome: "no-panels", read: 0, changes: [], notes: [], refused: [] };
  const refused: DpPassRefusal[] = [];
  const characters = await listCharacters();
  const castNames = characters.map((character) => character.name).filter(Boolean);
  const cameraMoveIds = STORYBOARD_CAMERA_MOVES.map((move) => move.id);
  const contract = storyboardBoardStyleContract(board);
  const card = board.treatmentCard ? treatmentCardContext(board.treatmentCard, "panels") : undefined;
  const scenes = [...new Set(panels.map((panel) => panel.sceneNumber))].sort((a, b) => a - b);
  const notes: string[] = [];
  const changes: DpPassPanelChange[] = [];
  /* One worker per brain slot: a scene past the slot count would queue inside the brain and spend its timeout waiting. */
  const settled = await pooled(scenes.map((sceneNumber) => async () => {
    const scenePanels = panels.filter((panel) => panel.sceneNumber === sceneNumber);
    const reply = await deps.chat(dpPassMessages({
      sceneNumber,
      sceneCount: scenes.length,
      sceneSetting: board.sceneSetting?.[String(sceneNumber)] ?? "",
      look: contract ? contract.world : "",
      panels: scenePanels.map((panel, index) => ({
        index: index + 1,
        beat: panel.beat,
        sketchPrompt: panel.sketchPrompt,
        motion: panel.motion ?? "",
        camera: panel.camera,
        shotSize: panel.shotSize ?? "unset",
        holdSeconds: panel.holdSeconds ?? null,
        arrows: (panel.subjectArrows ?? []).length,
      })),
      cameraMoveIds,
      castNames,
      card,
    }), sceneNumber);
    return parseDpPass(extractJson<Record<string, unknown>>(reply), scenePanels, refused);
  }));
  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      notes.push(`Scene ${scenes[index]} could not be read: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
      return;
    }
    changes.push(...result.value);
  });
  return { outcome: "read", read: panels.length, changes, notes, refused };
}

/* -------------------------------------------------------------------------- *
 * THE ACCEPT.
 * -------------------------------------------------------------------------- */

/** An accepted change as the artist sends it back: the panel, its values as shown, and the new values to write. */
export interface DpChangeSubmission {
  readonly panelId: string;
  readonly before: {
    readonly motion: string;
    readonly camera: string;
    readonly subjectArrows: readonly unknown[];
    readonly cameraDestination: string;
  };
  readonly motion?: string;
  readonly camera?: string;
  readonly cameraDestination?: string;
  readonly subjectArrows?: readonly unknown[];
  /** Labels only, used when the panel cannot be read. */
  readonly beat?: string;
  readonly sceneNumber?: number;
  readonly note?: string;
}

/** The panel moved since the DP read it: the artist accepted a change to words that are no longer there. */
export function dpChangeStaleReason(panel: PanelDpFields, before: DpChangeSubmission["before"]): string | null {
  const moved = [
    ...((panel.motion ?? "") !== before.motion ? ["motion line"] : []),
    ...(panel.camera !== before.camera ? ["camera"] : []),
    ...(arrowsKey(panel.subjectArrows ?? [], true) !== arrowsKey(before.subjectArrows, true) ? ["red arrows"] : []),
    /*
     * The destination is part of the stale check for the same reason the other
     * three are: accepting a change against words that have since moved writes
     * something nobody reviewed. It is the clause that decides what the camera
     * lands on, so a silent overwrite here is not cosmetic.
     */
    ...((panel.cameraDestination ?? "") !== before.cameraDestination ? ["camera destination"] : []),
  ];
  if (moved.length === 0) return null;
  return `its ${moved.join(" and ")} changed after the DP read it, so the panel keeps its current words. Ask the DP again to see a fresh proposal.`;
}

/** The same rules the DP's own answer is held to, on the values submitted; any unchanged or refused field refuses the whole change. */
export function dpChangeInvalidReason(panel: PanelDpFields, change: DpChangeSubmission): string | null {
  /*
   * The destination counts as something to write (wire-through audit
   * 2026-09-22). This list was the three fields the DP wrote before §8bo added
   * the fourth, so a change that named ONLY a destination — the DP naming the
   * ceiling on a panel already set to tilt-up, which is the exact case §8bo
   * asks for — was refused here as empty while the proposal path had accepted
   * it. The apply route's own validator (below) already listed all four.
   */
  if (change.motion === undefined && change.camera === undefined && change.cameraDestination === undefined && change.subjectArrows === undefined) return "the change names nothing to write.";
  const fields: [string, DpJudgement<unknown> | null][] = [
    ["motion line", change.motion === undefined ? null : judgeDpMotion(change.motion, panel)],
    ["camera", change.camera === undefined ? null : judgeDpCamera(change.camera, panel)],
    /*
     * Judged at apply time too, against the move this same change leaves in
     * place. Without this row a submitted destination was written unjudged —
     * the relational form §8bo measured being drawn as a man in the ceiling
     * would have been stored on the panel on a producer's say-so, and only the
     * composer's own re-check kept it out of the clip text.
     */
    ["camera destination", change.cameraDestination === undefined
      ? null
      : judgeDpCameraDestination(change.cameraDestination, panel, (change.camera ?? panel.camera) as StoryboardCameraMoveId)],
    ["red arrows", change.subjectArrows === undefined ? null : judgeDpArrows(change.subjectArrows, panel)],
  ];
  for (const [what, judged] of fields) {
    if (!judged) continue;
    if ("refused" in judged) return `the ${what} was refused: ${judged.refused}.`;
    if ("unchanged" in judged) return `the ${what} is already what the change would write.`;
  }
  return null;
}

export type DpApplyOutcome = PanelRevisionApplyOutcome<DpPassPanelChange>;

/**
 * Write the accepted changes, one panel at a time, through
 * `updateStoryboardPanel`. Each is judged under the store lock against the
 * panel as stored: stale, then the DP's rules. A refusal is reported for that
 * panel and writes nothing to it.
 */
export function applyDpChanges(projectId: string, changes: readonly DpChangeSubmission[]): Promise<DpApplyOutcome> {
  return applyPanelRevisions(projectId, changes, {
    /* Cast, never trusted: `refusal` below has checked every one of these values on the stored panel before the store writes them. */
    patch: (change) => ({
      ...(change.motion !== undefined ? { motion: change.motion } : {}),
      ...(change.camera !== undefined ? { camera: change.camera as StoryboardCameraMoveId } : {}),
      ...(change.cameraDestination !== undefined ? { cameraDestination: change.cameraDestination as string } : {}),
      ...(change.subjectArrows !== undefined ? { subjectArrows: change.subjectArrows as readonly StoryboardSubjectArrowV1[] } : {}),
    }),
    refusal: (panel, change) => dpChangeStaleReason(panel, change.before) ?? dpChangeInvalidReason(panel, change),
    applied: (before, written, change) => ({
      panelId: written.id,
      sceneNumber: written.sceneNumber,
      beat: written.beat,
      before: {
        motion: before.motion ?? "", camera: before.camera,
        subjectArrows: before.subjectArrows ?? [],
        cameraDestination: before.cameraDestination ?? "",
      },
      ...(change.motion !== undefined ? { motion: written.motion ?? "" } : {}),
      ...(change.camera !== undefined ? { camera: written.camera } : {}),
      ...(change.cameraDestination !== undefined ? { cameraDestination: written.cameraDestination ?? "" } : {}),
      ...(change.subjectArrows !== undefined ? { subjectArrows: written.subjectArrows ?? [] } : {}),
      note: change.note ?? "",
    }),
  });
}

const DP_CHANGE_KEYS = ["panelId", "before", "motion", "camera", "cameraDestination", "subjectArrows"] as const;
const ARROW_KEYS = ["id", "from", "to", "note"];
const POINT_KEYS = ["x", "y"];

function arrowsShapeError(value: unknown, label: string): string | null {
  if (!Array.isArray(value)) return `${label} must be a list.`;
  for (const [index, arrow] of value.entries()) {
    if (!isPlainObject(arrow) || Object.keys(arrow).some((key) => !ARROW_KEYS.includes(key))) return `${label} ${index + 1} must be an arrow {id, from, to, note}.`;
    for (const end of ["from", "to"] as const) {
      const point = arrow[end];
      if (point !== undefined && (!isPlainObject(point) || Object.keys(point).some((key) => !POINT_KEYS.includes(key)))) return `${label} ${index + 1} ${end} must be a point {x, y}.`;
    }
  }
  return null;
}

/** The apply route's body: `{ changes: DpChangeSubmission[] }`, shape only. */
export function parseDpApplyBody(body: unknown): { readonly changes: readonly DpChangeSubmission[] } | { readonly error: string } {
  const read = readPanelRevisionChanges(body, DP_CHANGE_KEYS, (change, position) => {
    const before = change.before;
    if (!isPlainObject(before) || Object.keys(before).sort().join(",") !== "camera,cameraDestination,motion,subjectArrows") return `Change ${position} needs before: { motion, camera, cameraDestination, subjectArrows } as the DP read them.`;
    if (typeof before.motion !== "string" || typeof before.camera !== "string") return `Change ${position} before.motion and before.camera must be text.`;
    /* Compared, never written: the stored arrows are echoed as they are. */
    if (!Array.isArray(before.subjectArrows)) return `Change ${position} before.subjectArrows must be a list.`;
    if (change.motion === undefined && change.camera === undefined
      && change.cameraDestination === undefined && change.subjectArrows === undefined) return `Change ${position} names nothing to write.`;
    if (change.motion !== undefined && typeof change.motion !== "string") return `Change ${position} motion must be text.`;
    if (change.camera !== undefined && typeof change.camera !== "string") return `Change ${position} camera must be text.`;
    return change.subjectArrows === undefined ? null : arrowsShapeError(change.subjectArrows, `Change ${position} arrow`);
  });
  return "error" in read ? read : { changes: read.changes as unknown as readonly DpChangeSubmission[] };
}

/**
 * The pass as it always ran for the callers that ask it to write (the walk
 * scripts): propose, then accept every proposed change. Each write still goes
 * through the same judged accept, so a panel edited while the brain was
 * reading keeps its words and says so in the notes.
 */
export async function runDpPass(input: { readonly projectId: string }, deps: DpPassDependencies): Promise<DpPassOutcome> {
  const proposal = await proposeDpPass(input, deps);
  if (proposal.outcome !== "read") return { outcome: proposal.outcome, read: 0, changed: [], notes: [], refused: [] };
  const accepted = await applyDpChanges(input.projectId, proposal.changes);
  const written = new Set(accepted.applied.map((change) => change.panelId));
  return {
    outcome: "read",
    read: proposal.read,
    changed: proposal.changes.filter((change) => written.has(change.panelId)),
    notes: [...proposal.notes, ...accepted.refused.map((refusal) => `${refusal.beat}: ${refusal.reason}`)],
    refused: proposal.refused,
  };
}
