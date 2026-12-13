/**
 * THE SHOT ORDER PROPOSAL: every change to the order of built Shots is reviewed and accepted by the artist.
 *
 * Version 1 (2026-09-07) is the Director's "one shot earlier or later". It is still read, decided and shown exactly as
 * it was recorded; nothing issues it any more.
 *
 * Version 2 (spec §2.4, P3) is its generalisation to the whole order of built Shots: a list of operations (move, the
 * whole order, insert, copy, split, merge with the next, take out to the "Out of the film" bin, put back, and on a Film
 * "the Shots follow the plan"), planned here as pure data against the project as it stands. The preview is the complete
 * film before and after, the bin before and after, and every consequence, each said and kept, never cleared. The store
 * applies an accepted preview in ONE write, Shots, bin and board panels together, after checking that the project is
 * still the one the preview was made from; anything else is stale, refused and never merged.
 *
 * Browser-safe and pure: the card renders a proposal with these types, and only the store decides one.
 */
import type { OutOfFilmShot, Project, Shot } from "@/lib/projects/types";
import { planShotReorder } from "@/lib/projects/shot-reorder";
import { parseTimelineEdit, parseTimelineEditMode, planEditedTimeline, type TimelineEdit, type TimelineEditMode } from "@/lib/projects/timeline-edit";
import { hasFilmBoardPanels, parseFilmPanelMetadata } from "@/lib/projects/film-board-types";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";

/** A closed, server-issued instruction. Free-form Director chat cannot create execution authority. */
export interface DirectorReorderRequest { shotId: string; direction: "earlier" | "later" }
export interface DirectorReorderRow {
  id: string;
  label: string;
  index: number;
  audioStart: number | null;
  audioEnd: number | null;
  durationSeconds: number;
  sceneNumber: number | null;
  clipEdit?: TimelineEdit;
}
export interface DirectorReorderLayout {
  shots: DirectorReorderRow[];
  originalShotOrder: string[] | null;
}
export interface DirectorReorderProposalV1 {
  version: 1;
  id: string;
  projectId: string;
  action: "reorder-shots";
  requested: DirectorReorderRequest;
  reason: string;
  createdAt: string;
  source: DirectorReorderLayout & { projectRevision: string; timelineEditMode?: TimelineEditMode };
  preview: DirectorReorderLayout;
  decision: null
    | { kind: "accepted" | "refused"; actor: "producer"; at: string }
    | { kind: "stale"; actor: "system"; at: string; reason: string };
}
/** Either version, as the journal holds it. */
export type DirectorReorderProposal = DirectorReorderProposalV1 | ShotOrderProposal;
export interface DirectorReorderProposalView {
  proposal: DirectorReorderProposal;
  historySyncPending: boolean;
}

export class DirectorProposalError extends Error {
  readonly status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = "DirectorProposalError";
    this.status = status;
  }
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const keys = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(k => Object.hasOwn(v, k));
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const iso = (v: unknown): v is string => text(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every(text) && new Set(v).size === v.length;

export function parseDirectorReorderRequest(v: unknown): DirectorReorderRequest | null {
  return object(v) && keys(v, ["shotId", "direction"]) && text(v.shotId)
    && (v.direction === "earlier" || v.direction === "later")
    ? { shotId: v.shotId, direction: v.direction } : null;
}

export function parseDirectorReorderDecision(v: unknown): { proposalId: string; decision: "accept" | "refuse" } | null {
  return object(v) && keys(v, ["proposalId", "decision"]) && text(v.proposalId)
    && (v.decision === "accept" || v.decision === "refuse")
    ? { proposalId: v.proposalId, decision: v.decision } : null;
}

function validRows(v: unknown, mode?: TimelineEditMode): v is DirectorReorderRow[] {
  return Array.isArray(v) && v.length >= 2 && new Set(v.map(s => object(s) ? s.id : null)).size === v.length
    && v.every(s => object(s) && keys(s, ["id", "label", "index", "audioStart", "audioEnd", "durationSeconds", "sceneNumber", ...(mode ? ["clipEdit"] : [])])
      && (!mode || (!!parseTimelineEdit(s.clipEdit) && (s.clipEdit as TimelineEdit).outputFps === mode.fps))
      && text(s.id) && typeof s.label === "string" && finite(s.index) && Number.isInteger(s.index) && s.index >= 0
      && (s.audioStart === null || finite(s.audioStart)) && (s.audioEnd === null || finite(s.audioEnd))
      && finite(s.durationSeconds) && s.durationSeconds > 0
      && (s.sceneNumber === null || (finite(s.sceneNumber) && Number.isInteger(s.sceneNumber) && s.sceneNumber >= 0)));
}

/** Old stores have no journal. A present malformed record is never made executable by normalization. */
export function parseDirectorReorderProposal(v: unknown): DirectorReorderProposal | null {
  return object(v) && v.version === 2 ? parseShotOrderProposal(v) : parseDirectorReorderProposalV1(v);
}

function parseDirectorReorderProposalV1(v: unknown): DirectorReorderProposalV1 | null {
  if (!object(v) || !keys(v, ["version", "id", "projectId", "action", "requested", "reason", "createdAt", "source", "preview", "decision"])
    || v.version !== 1 || v.action !== "reorder-shots" || !text(v.id) || !text(v.projectId)
    || !parseDirectorReorderRequest(v.requested) || !text(v.reason) || !iso(v.createdAt)) return null;
  const { source, preview, decision } = v;
  if (!object(source) || !keys(source, ["shots", "originalShotOrder", "projectRevision", ...(Object.hasOwn(source, "timelineEditMode") ? ["timelineEditMode"] : [])]) || !iso(source.projectRevision)
    || !object(preview) || !keys(preview, ["shots", "originalShotOrder"])) return null;
  const mode = Object.hasOwn(source, "timelineEditMode") ? parseTimelineEditMode(source.timelineEditMode) : undefined;
  if (mode === null) return null;
  if (!validRows(source.shots, mode) || !validRows(preview.shots, mode)
    || !(source.originalShotOrder === null || ids(source.originalShotOrder))
    || !(preview.originalShotOrder === null || ids(preview.originalShotOrder))) return null;
  const sourceIds = new Set(source.shots.map(s => s.id));
  if (source.shots.length !== preview.shots.length || !preview.shots.every((s, i) => sourceIds.has(s.id) && s.index === i)
    || !sourceIds.has((v.requested as unknown as DirectorReorderRequest).shotId)) return null;
  if (decision !== null) {
    if (!object(decision) || !iso(decision.at)) return null;
    if (decision.kind === "accepted" || decision.kind === "refused") {
      if (!keys(decision, ["kind", "actor", "at"]) || decision.actor !== "producer") return null;
    } else if (decision.kind === "stale") {
      if (!keys(decision, ["kind", "actor", "at", "reason"]) || decision.actor !== "system" || !text(decision.reason)) return null;
    } else return null;
  }
  return structuredClone(v) as unknown as DirectorReorderProposalV1;
}

function row(shot: Shot, mode?: TimelineEditMode): DirectorReorderRow {
  return { id: shot.id, label: shot.label, index: shot.index, audioStart: shot.audioStart ?? null,
    audioEnd: shot.audioEnd ?? null, durationSeconds: shot.durationSeconds, sceneNumber: shot.sceneNumber ?? null,
    ...(mode ? { clipEdit: structuredClone(shot.clipEdit!) } : {}) };
}

export function directorReorderSource(project: Project): DirectorReorderProposalV1["source"] {
  const shots = [...project.shots].sort((a, b) => a.index - b.index);
  if (project.timelineEditMode) planEditedTimeline(shots, project.timelineEditMode);
  return { shots: shots.map(shot => row(shot, project.timelineEditMode)),
    originalShotOrder: project.originalShotOrder ? [...project.originalShotOrder] : null,
    projectRevision: project.updatedAt,
    ...(project.timelineEditMode ? { timelineEditMode: { ...project.timelineEditMode } } : {}) };
}

/** Version 1, kept for the proposals it recorded (their accept re-plans with it) and for their readers. */
export function createDirectorReorderProposal(
  project: Project, requested: DirectorReorderRequest, id: string, createdAt: string,
): DirectorReorderProposalV1 {
  if (!parseDirectorReorderRequest(requested)) throw new DirectorProposalError("Select one shot and an earlier or later direction.", 400);
  const source = directorReorderSource(project);
  const orderedIds = source.shots.map(s => s.id);
  const position = orderedIds.indexOf(requested.shotId);
  const destination = position + (requested.direction === "earlier" ? -1 : 1);
  if (position < 0) throw new DirectorProposalError("The selected shot no longer exists.", 404);
  if (destination < 0 || destination >= orderedIds.length) throw new DirectorProposalError("That shot is already at this end of the cut.");
  [orderedIds[position], orderedIds[destination]] = [orderedIds[destination], orderedIds[position]];
  const preview: DirectorReorderLayout = {
    shots: planShotReorder(project.shots, orderedIds, project.timelineEditMode).map(patch => ({
      id: patch.shotId, label: project.shots.find(s => s.id === patch.shotId)!.label,
      index: patch.index, audioStart: patch.audioStart, audioEnd: patch.audioEnd,
      durationSeconds: patch.durationSeconds, sceneNumber: patch.sceneNumber ?? null,
      ...(project.timelineEditMode ? { clipEdit: structuredClone(project.shots.find(shot => shot.id === patch.shotId)!.clipEdit!) } : {}),
    })),
    originalShotOrder: source.originalShotOrder?.length ? [...source.originalShotOrder] : source.shots.map(s => s.id),
  };
  const proposal: DirectorReorderProposalV1 = {
    version: 1, id, projectId: project.id, action: "reorder-shots", requested: { ...requested },
    reason: `You requested “${source.shots[position].label}” one position ${requested.direction}. ${project.timelineEditMode
      ? "Each take keeps its trim, hold, scene and generation settings; only contiguous cut positions change."
      : "The existing timeline slots determine the timing and scene changes shown below."}`,
    createdAt, source, preview, decision: null,
  };
  if (!parseDirectorReorderProposal(proposal)) throw new DirectorProposalError("The current timeline cannot form a complete reorder preview.");
  return proposal;
}

export function directorReorderProposalMatches(project: Project, proposal: DirectorReorderProposalV1): boolean {
  try {
    if (project.id !== proposal.projectId || JSON.stringify(directorReorderSource(project)) !== JSON.stringify(proposal.source)) return false;
    return JSON.stringify(createDirectorReorderProposal(project, proposal.requested, proposal.id, proposal.createdAt).preview) === JSON.stringify(proposal.preview);
  } catch { return false; }
}

/* ================================================================== version 2: the whole order of built Shots */

/**
 * ONE CHANGE TO THE FILM'S BUILT SHOTS. A shot is named by its id, or, when this proposal makes it, by `new-<n>` (the
 * shot operation n makes), so a later operation of the same proposal can name it. Indices are 0-based places in the
 * film as it stands after the shot leaves its place.
 */
export type ShotOrderOp =
  | { readonly op: "move"; readonly shot: string; readonly index: number }
  /** The whole film order: every Shot in the film, once. */
  | { readonly op: "order"; readonly order: readonly string[] }
  /** Out of the film, into the "Out of the film" bin, with every still, clip, take and Run id it has. */
  | { readonly op: "remove"; readonly shot: string }
  /** Back from the bin, at `index`. */
  | { readonly op: "restore"; readonly shot: string; readonly index: number }
  /** A new, empty Shot. */
  | { readonly op: "insert"; readonly index: number; readonly label: string }
  /** A new Shot right after it with its words and settings; no still, no clip, no takes. */
  | { readonly op: "duplicate"; readonly shot: string }
  /** It keeps its first `seconds` and its takes; a new Shot after it, with its words, holds the rest and needs a still. */
  | { readonly op: "split"; readonly shot: string; readonly seconds: number }
  /** It takes in the next Shot's time; the next leaves the film for the bin. Refused when both have clips. */
  | { readonly op: "merge-next"; readonly shot: string }
  /** On a Film: every built Shot takes its plan's place and address, and a Shot whose plan shot left the plan leaves the film. */
  | { readonly op: "follow-plan" };
export const SHOT_ORDER_OPS = ["move", "order", "remove", "restore", "insert", "duplicate", "split", "merge-next", "follow-plan"] as const;
export const SHOT_ORDER_MAX_OPS = 64;
/** Who asked: the artist's gesture, the Director's earlier/later, or a Film's plan (the refresh's drift report, a plan accept). */
export type ShotOrderOrigin = "artist" | "director" | "plan";
const ORIGINS: readonly ShotOrderOrigin[] = ["artist", "director", "plan"];

export interface ShotOrderRow {
  /** The Shot's id; `new-<n>` for a Shot this proposal makes, until the accept gives it one. */
  readonly id: string;
  readonly label: string;
  readonly index: number;
  readonly audioStart: number | null;
  readonly audioEnd: number | null;
  readonly durationSeconds: number;
  readonly sceneNumber: number | null;
  /** The board panel it was built from. */
  readonly panelId: string | null;
  /** What it carries, kept wherever it goes. */
  readonly still: boolean;
  readonly clip: boolean;
  readonly takes: number;
  /** A Shot this proposal makes, and the Shot whose words it has (null for an empty insert). */
  readonly made: { readonly kind: "insert" | "duplicate" | "split"; readonly from: string | null } | null;
  readonly clipEdit?: TimelineEdit;
}
export interface ShotOrderBinRow {
  readonly id: string;
  readonly label: string;
  /** Its place in the film when it left (1-based). */
  readonly place: number;
  readonly still: boolean;
  readonly clip: boolean;
  readonly takes: number;
  /** When it left; null for a Shot this proposal takes out. */
  readonly leftAt: string | null;
}
export interface ShotOrderLayout {
  /** The film, in order. */
  readonly shots: readonly ShotOrderRow[];
  /** The "Out of the film" bin. */
  readonly bin: readonly ShotOrderBinRow[];
  /** The board's panels in order, or null with no board. */
  readonly panels: readonly string[] | null;
  readonly originalShotOrder: readonly string[] | null;
}
export type ShotOrderConsequenceKind = "leaves" | "returns" | "new" | "hold" | "bridge" | "landing" | "panels" | "approval" | "plan" | "song";
export interface ShotOrderConsequence { readonly kind: ShotOrderConsequenceKind; readonly shot: string | null; readonly text: string }
export interface ShotOrderProposal {
  version: 2;
  id: string;
  projectId: string;
  action: "shot-order";
  ops: ShotOrderOp[];
  origin: ShotOrderOrigin;
  reason: string;
  createdAt: string;
  source: ShotOrderLayout & { readonly projectRevision: string; readonly timelineEditMode?: TimelineEditMode };
  preview: ShotOrderLayout & {
    /** The built Film Shots whose plan address (`Shot.film`) the accept brings up to date from their panel. */
    readonly filmCarried: readonly string[];
    readonly consequences: readonly ShotOrderConsequence[];
  };
  decision: DirectorReorderProposalV1["decision"];
}

const whole = (v: unknown, min = 0): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min;
const shotKey = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 300 && v.trim() === v;

/** A request's operation list, or why it is not one. Every field is checked; nothing is coerced. */
export function parseShotOrderOps(value: unknown): ShotOrderOp[] | string {
  if (!Array.isArray(value) || value.length < 1 || value.length > SHOT_ORDER_MAX_OPS) return `ops must be a list of 1-${SHOT_ORDER_MAX_OPS} changes.`;
  const out: ShotOrderOp[] = [];
  for (const [at, entry] of value.entries()) {
    if (!object(entry) || !SHOT_ORDER_OPS.includes(entry.op as typeof SHOT_ORDER_OPS[number])) return `ops[${at}] is not a change to the Shot order.`;
    const op = entry.op as ShotOrderOp["op"];
    const ok = op === "move" || op === "restore" ? keys(entry, ["op", "shot", "index"]) && shotKey(entry.shot) && whole(entry.index)
      : op === "order" ? keys(entry, ["op", "order"]) && Array.isArray(entry.order) && entry.order.length > 0 && entry.order.length <= 1000 && entry.order.every(shotKey) && new Set(entry.order).size === entry.order.length
        : op === "insert" ? keys(entry, ["op", "index", "label"]) && whole(entry.index) && typeof entry.label === "string" && entry.label.trim().length > 0 && entry.label.length <= 120
          : op === "split" ? keys(entry, ["op", "shot", "seconds"]) && shotKey(entry.shot) && finite(entry.seconds) && entry.seconds > 0
            : op === "follow-plan" ? keys(entry, ["op"])
              : keys(entry, ["op", "shot"]) && shotKey(entry.shot);
    if (!ok) return `ops[${at}] (${op}) has missing, extra or malformed fields.`;
    out.push(structuredClone(entry) as unknown as ShotOrderOp);
  }
  return out;
}
export function parseShotOrderOrigin(value: unknown): ShotOrderOrigin | null {
  return ORIGINS.includes(value as ShotOrderOrigin) ? value as ShotOrderOrigin : null;
}

const nullableFinite = (v: unknown) => v === null || finite(v);
function validOrderRow(v: unknown): v is ShotOrderRow {
  if (!object(v)) return false;
  const hasEdit = Object.hasOwn(v, "clipEdit");
  if (!keys(v, ["id", "label", "index", "audioStart", "audioEnd", "durationSeconds", "sceneNumber", "panelId", "still", "clip", "takes", "made", ...(hasEdit ? ["clipEdit"] : [])])) return false;
  const made = v.made;
  return text(v.id) && typeof v.label === "string" && whole(v.index) && nullableFinite(v.audioStart) && nullableFinite(v.audioEnd)
    && finite(v.durationSeconds) && v.durationSeconds > 0 && (v.sceneNumber === null || whole(v.sceneNumber))
    && (v.panelId === null || text(v.panelId)) && typeof v.still === "boolean" && typeof v.clip === "boolean" && whole(v.takes)
    && (made === null || (object(made) && keys(made, ["kind", "from"]) && ["insert", "duplicate", "split"].includes(made.kind as string) && (made.from === null || text(made.from))))
    && (!hasEdit || !!parseTimelineEdit(v.clipEdit));
}
function validBinRow(v: unknown): v is ShotOrderBinRow {
  return object(v) && keys(v, ["id", "label", "place", "still", "clip", "takes", "leftAt"]) && text(v.id) && typeof v.label === "string"
    && whole(v.place, 1) && typeof v.still === "boolean" && typeof v.clip === "boolean" && whole(v.takes) && (v.leftAt === null || iso(v.leftAt));
}
function validLayout(v: Record<string, unknown>): boolean {
  return Array.isArray(v.shots) && v.shots.every(validOrderRow) && v.shots.every((row, at) => (row as ShotOrderRow).index === at)
    && new Set((v.shots as ShotOrderRow[]).map((row) => row.id)).size === v.shots.length
    && Array.isArray(v.bin) && v.bin.every(validBinRow) && new Set((v.bin as ShotOrderBinRow[]).map((row) => row.id)).size === v.bin.length
    && (v.panels === null || ids(v.panels)) && (v.originalShotOrder === null || ids(v.originalShotOrder));
}
function parseShotOrderProposal(v: Record<string, unknown>): ShotOrderProposal | null {
  if (!keys(v, ["version", "id", "projectId", "action", "ops", "origin", "reason", "createdAt", "source", "preview", "decision"])
    || v.version !== 2 || v.action !== "shot-order" || !text(v.id) || !text(v.projectId) || !parseShotOrderOrigin(v.origin)
    || !text(v.reason) || !iso(v.createdAt) || typeof parseShotOrderOps(v.ops) === "string") return null;
  const { source, preview, decision } = v;
  const hasMode = object(source) && Object.hasOwn(source, "timelineEditMode");
  if (!object(source) || !keys(source, ["shots", "bin", "panels", "originalShotOrder", "projectRevision", ...(hasMode ? ["timelineEditMode"] : [])])
    || !iso(source.projectRevision) || (hasMode && !parseTimelineEditMode(source.timelineEditMode)) || !validLayout(source)) return null;
  if (!object(preview) || !keys(preview, ["shots", "bin", "panels", "originalShotOrder", "filmCarried", "consequences"]) || !validLayout(preview)
    || !ids(preview.filmCarried) || !Array.isArray(preview.consequences)
    || !preview.consequences.every((row) => object(row) && keys(row, ["kind", "shot", "text"]) && typeof row.kind === "string" && (row.shot === null || text(row.shot)) && text(row.text))) return null;
  if (decision !== null) {
    if (!object(decision) || !iso(decision.at)) return null;
    if (decision.kind === "accepted" || decision.kind === "refused") {
      if (!keys(decision, ["kind", "actor", "at"]) || decision.actor !== "producer") return null;
    } else if (decision.kind === "stale") {
      if (!keys(decision, ["kind", "actor", "at", "reason"]) || decision.actor !== "system" || !text(decision.reason)) return null;
    } else return null;
  }
  return structuredClone(v) as unknown as ShotOrderProposal;
}

/** The context only the store has: whether the cut on Edit uses a Shot's media (such a Shot cannot leave the film). */
export interface ShotOrderContext { readonly usedByCut?: (shot: Shot) => boolean }
export type ShotOrderPlan =
  | { readonly ok: true; readonly source: ShotOrderProposal["source"]; readonly preview: ShotOrderProposal["preview"]; readonly summary: readonly string[] }
  | { readonly ok: false; readonly error: string };

interface Entry {
  key: string;
  shot: Shot | null;
  label: string;
  durationSeconds: number;
  sceneNumber: number | null;
  audioStart: number | null;
  audioEnd: number | null;
  made: ShotOrderRow["made"];
  /** The Shot whose words a made Shot has (its key). */
  from: string | null;
}
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const secondsText = (n: number) => `${Math.round(n * 100) / 100} s`;
const nn = (place: number) => String(place).padStart(2, "0");
const ranged = (row: { audioStart: number | null; audioEnd: number | null }) => row.audioStart !== null && row.audioEnd !== null && row.audioEnd > row.audioStart;
function takesOf(shot: Shot): number { return (shot.takes?.length ?? 0) + (shot.originalClip ? 1 : 0); }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).filter((key) => (value as Record<string, unknown>)[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
/** "with its still, its clip and 2 earlier takes", "with nothing made yet". */
function mediaWords(row: { still: boolean; clip: boolean; takes: number }): string {
  const parts = [row.still ? "its still" : null, row.clip ? "its clip" : null, row.takes ? `${row.takes} earlier take${row.takes === 1 ? "" : "s"}` : null].filter(Boolean) as string[];
  return parts.length ? `with ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`}` : "with nothing made for it yet";
}

/** The project's built Shots, its bin and its board's panels, as a proposal records them. */
function shotOrderLayout(project: Project): ShotOrderProposal["source"] {
  const mode = project.timelineEditMode;
  const shots = [...project.shots].sort((a, b) => a.index - b.index).map((shot, at): ShotOrderRow => ({
    id: shot.id, label: shot.label, index: at, audioStart: shot.audioStart ?? null, audioEnd: shot.audioEnd ?? null,
    durationSeconds: shot.durationSeconds, sceneNumber: shot.sceneNumber ?? null, panelId: shot.storyboardPanelId ?? null,
    still: !!shot.keyframe, clip: !!shot.clip, takes: takesOf(shot), made: null,
    ...(mode && shot.clipEdit ? { clipEdit: structuredClone(shot.clipEdit) } : {}),
  }));
  const bin = (project.outOfFilm ?? []).map((entry: OutOfFilmShot): ShotOrderBinRow => ({ id: entry.shot.id, label: entry.shot.label, place: entry.place,
    still: !!entry.shot.keyframe, clip: !!entry.shot.clip, takes: takesOf(entry.shot), leftAt: entry.leftAt }));
  const panels = project.storyboardBoard ? [...project.storyboardBoard.panels].sort((a, b) => a.order - b.order).map((panel) => panel.id) : null;
  return { shots, bin, panels, originalShotOrder: project.originalShotOrder?.length ? [...project.originalShotOrder] : null,
    projectRevision: project.updatedAt, ...(mode ? { timelineEditMode: { ...mode } } : {}) };
}

/**
 * THE CHANGE, PLANNED (pure). The operations applied in order to the film as it stands, then:
 *   - ON A FILM the plan leads: every built Shot with a Film panel plays in its panel's place among the plan's (the
 *     places Film Shots hold now, in the plan's order, so `filmShotOrderDrift` reads in order after the accept) and takes
 *     its panel's plan address (`Shot.film`). A Film Shot is never moved, copied, split or merged here: those change the
 *     plan, which is the Board's draft; its Shots follow with a proposal of their own (`follow-plan`).
 *   - ON ANY OTHER BOARD the panels follow the Shots: the panels a Shot was built from take the Shots' order, in the
 *     places they hold, so the two orders never drift.
 *   - TIMING: an order change alone re-flows through the cut's slots exactly as the timeline's drag always has
 *     (`planShotReorder`); a change of the shots themselves keeps every Shot's own length (or, on a cut laid on the song,
 *     its own slot of it), and refuses what the song's slots or the edited cut cannot hold.
 */
export function planShotOrderChange(project: Project, ops: readonly ShotOrderOp[], context: ShotOrderContext = {}): ShotOrderPlan {
  const source = shotOrderLayout(project);
  const parsed = parseShotOrderOps(ops);
  if (typeof parsed === "string") return { ok: false, error: parsed };
  const board = project.storyboardBoard ?? null, filmBoard = !!board && hasFilmBoardPanels(board), mode = project.timelineEditMode;
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  const scored = !mode && ordered.some(ranged);
  const panelsById = new Map((board?.panels ?? []).map((panel) => [panel.id, panel]));
  const rank = new Map<string, number>();
  for (const panel of [...(board?.panels ?? [])].sort((a, b) => a.order - b.order)) if (parseFilmPanelMetadata(panel.film)) rank.set(panel.id, rank.size);
  const planned = (entry: Entry) => !!entry.shot?.storyboardPanelId && rank.has(entry.shot.storyboardPanelId);
  const entryOf = (shot: Shot): Entry => ({ key: shot.id, shot, label: shot.label, durationSeconds: shot.durationSeconds, sceneNumber: shot.sceneNumber ?? null,
    audioStart: shot.audioStart ?? null, audioEnd: shot.audioEnd ?? null, made: null, from: null });
  const film: Entry[] = ordered.map(entryOf);
  const bin: { entry: Entry; place: number; leftAt: string | null }[] = (project.outOfFilm ?? []).map((row) => ({ entry: entryOf(row.shot), place: row.place, leftAt: row.leftAt }));
  const summary: string[] = [];
  let followed = false;

  const name = (entry: Entry) => { const at = film.indexOf(entry); return `${at >= 0 ? nn(at + 1) : "A shot"} “${entry.label}”`; };
  const find = (key: string) => film.find((entry) => entry.key === key) ?? null;
  const fail = (at: number, error: string): ShotOrderPlan => ({ ok: false, error: parsed.length > 1 ? `Change ${at + 1}: ${error}` : error });
  const usedByCut = (entry: Entry) => !!entry.shot && !!context.usedByCut?.(entry.shot);
  const filmMove = (entry: Entry) => `On a Film each built Shot plays in its plan's place. Move ${name(entry)} on the Board's strip (a plan draft); its Shot follows with one proposal.`;
  const newShotRefusal = (verb: string): string | null => filmBoard ? `On a Film a new shot starts in the plan: ${verb} on the Board's strip (a plan draft), then Build adds its Shot.`
    : scored ? "This cut is laid on the song: every shot owns a slot of it, so a shot cannot be added, copied, split or merged here without leaving part of the song uncovered."
      : mode ? "This cut is edited take by take on Edit; add, copy, split and merge shots there." : null;
  const toBin = (entry: Entry) => { film.splice(film.indexOf(entry), 1); if (entry.shot) bin.push({ entry, place: ordered.indexOf(entry.shot) + 1 || film.length + 1, leftAt: null }); };

  for (const [at, op] of parsed.entries()) {
    if (op.op === "follow-plan") {
      if (!filmBoard) return fail(at, "Only a Film's Shots follow a plan; this board is not a Film's.");
      for (const entry of [...film]) {
        const metadata = parseFilmPanelMetadata(entry.shot?.film);
        if (metadata && !planned(entry)) {
          if (usedByCut(entry)) return fail(at, `${name(entry)} is no longer in the plan, and the cut on Edit uses it. Lift it from the cut there first; then it can leave the film.`);
          summary.push(`${name(entry)} is no longer in the plan, so it leaves the film for the Out of the film bin.`);
          toBin(entry);
        }
      }
      followed = true;
      continue;
    }
    if (op.op === "insert") {
      const refusal = newShotRefusal("copy a shot and change its words");
      if (refusal) return fail(at, refusal);
      if (op.index > film.length) return fail(at, "That is not a place in the film.");
      const before = film[op.index - 1] ?? film[op.index] ?? null;
      const entry: Entry = { key: `new-${at}`, shot: null, label: op.label.trim(), durationSeconds: project.defaultDurationSeconds, sceneNumber: before?.sceneNumber ?? null,
        audioStart: null, audioEnd: null, made: { kind: "insert", from: null }, from: null };
      film.splice(op.index, 0, entry);
      summary.push(`A new shot, “${entry.label}”, at ${nn(op.index + 1)}.`);
      continue;
    }
    if (op.op === "order") {
      const keysNow = film.map((entry) => entry.key);
      if (op.order.length !== keysNow.length || op.order.some((key) => !keysNow.includes(key))) return fail(at, "The order must list every Shot in the film exactly once.");
      const next = op.order.map((key) => find(key)!);
      if (filmBoard) {
        const plannedNow = film.filter(planned).map((entry) => entry.key), plannedNext = next.filter(planned).map((entry) => entry.key);
        const moved = plannedNow.findIndex((key, index) => key !== plannedNext[index]);
        if (moved >= 0) return fail(at, filmMove(find(plannedNow[moved])!));
      }
      film.splice(0, film.length, ...next);
      summary.push("The Shots take a new order.");
      continue;
    }
    if (op.op === "restore") {
      const row = bin.find((entry) => entry.entry.key === op.shot);
      if (!row) return fail(at, "That shot is not in the Out of the film bin.");
      if (op.index > film.length) return fail(at, "That is not a place in the film.");
      if (mode && (!row.entry.shot?.clip || !row.entry.shot.clipEdit)) return fail(at, `“${row.entry.label}” has no edited take, so it cannot come back into a cut edited take by take.`);
      if (scored && ranged(row.entry)) {
        const clash = film.find((entry) => ranged(entry) && entry.audioStart! < row.entry.audioEnd! - 1e-6 && row.entry.audioStart! < entry.audioEnd! - 1e-6);
        if (clash) return fail(at, `“${row.entry.label}”'s part of the song (${secondsText(row.entry.audioStart!)}–${secondsText(row.entry.audioEnd!)}) is now ${name(clash)}'s. Move that shot, or snap the cut to the beat, before putting it back.`);
      }
      bin.splice(bin.indexOf(row), 1);
      film.splice(op.index, 0, row.entry);
      summary.push(`“${row.entry.label}” comes back into the film at ${nn(op.index + 1)}.`);
      continue;
    }
    const entry = find(op.shot);
    if (!entry) return fail(at, "That shot is no longer in the film.");
    if (op.op === "move") {
      if (filmBoard && planned(entry)) return fail(at, filmMove(entry));
      if (op.index >= film.length) return fail(at, "That is not a place in the film.");
      const from = name(entry);
      film.splice(film.indexOf(entry), 1);
      film.splice(op.index, 0, entry);
      summary.push(`${from} moves to ${nn(op.index + 1)}.`);
    } else if (op.op === "remove") {
      if (usedByCut(entry)) return fail(at, `The cut on Edit uses ${name(entry)}. Lift it from the cut there first; then it can leave the film.`);
      summary.push(`${name(entry)} leaves the film for the Out of the film bin.`);
      if (entry.shot) toBin(entry); else film.splice(film.indexOf(entry), 1);
    } else if (op.op === "duplicate") {
      const refusal = newShotRefusal(`copy ${name(entry)}`);
      if (refusal) return fail(at, refusal);
      const copy: Entry = { ...entry, key: `new-${at}`, shot: null, label: `${entry.label} (copy)`, audioStart: null, audioEnd: null,
        made: { kind: "duplicate", from: entry.made ? entry.from : entry.key }, from: entry.made ? entry.from : entry.key };
      summary.push(`${name(entry)} is copied right after it: its words, no still, no clip.`);
      film.splice(film.indexOf(entry) + 1, 0, copy);
    } else if (op.op === "split") {
      const refusal = newShotRefusal(`split ${name(entry)}`);
      if (refusal) return fail(at, refusal);
      const rest = round6(entry.durationSeconds - op.seconds);
      if (op.seconds < 1 || rest < 1) return fail(at, `Each half of a split holds at least 1 s; ${name(entry)} holds ${secondsText(entry.durationSeconds)}.`);
      const second: Entry = { ...entry, key: `new-${at}`, shot: null, label: `${entry.label} · 2`, durationSeconds: rest, audioStart: null, audioEnd: null,
        made: { kind: "split", from: entry.made ? entry.from : entry.key }, from: entry.made ? entry.from : entry.key };
      summary.push(`${name(entry)} splits at ${secondsText(op.seconds)}: it keeps its still and takes, and a new shot after it holds the last ${secondsText(rest)}.`);
      entry.durationSeconds = round6(op.seconds);
      film.splice(film.indexOf(entry) + 1, 0, second);
    } else {
      /* merge-next */
      const next = film[film.indexOf(entry) + 1];
      if (!next) return fail(at, `${name(entry)} is the last shot of the film; there is no next shot to merge.`);
      if (filmBoard && (planned(entry) || planned(next))) return fail(at, `On a Film two shots merge in the plan: Merge with next on the Board's strip; the Shot it takes in then leaves the film with one proposal.`);
      const refusal = newShotRefusal(`merge ${name(entry)}`);
      if (refusal) return fail(at, refusal);
      if (entry.shot?.clip && next.shot?.clip) return fail(at, `${name(entry)} and ${name(next)} both have clips. Merging would keep one clip for both; make a dissolve between them on Edit instead.`);
      const total = round6(entry.durationSeconds + next.durationSeconds);
      if (total > LTX25_MEASURED_SAFE_SECONDS) return fail(at, `Together they would hold ${secondsText(total)}; a shot holds at most ${LTX25_MEASURED_SAFE_SECONDS} s, the longest take measured to render.`);
      if (usedByCut(next)) return fail(at, `The cut on Edit uses ${name(next)}. Lift it from the cut there first; then it can leave the film.`);
      summary.push(`${name(entry)} takes in ${name(next)}: one shot of ${secondsText(total)}; ${name(next)} leaves the film for the bin.`);
      entry.durationSeconds = total;
      if (next.shot) toBin(next); else film.splice(film.indexOf(next), 1);
    }
  }

  /* ON A FILM THE PLAN LEADS: the places Film Shots hold, filled in the plan's order. */
  if (filmBoard) {
    const places = film.flatMap((entry, at) => planned(entry) ? [at] : []);
    const inPlan = places.map((at) => film[at]).sort((a, b) => rank.get(a.shot!.storyboardPanelId!)! - rank.get(b.shot!.storyboardPanelId!)!);
    places.forEach((at, n) => { film[at] = inPlan[n]; });
  }

  /* TIMING. An order change alone re-flows exactly as the timeline always has; anything else keeps each Shot's own. */
  const sameSet = film.length === ordered.length && film.every((entry) => !!entry.shot && ordered.includes(entry.shot) && entry.durationSeconds === entry.shot.durationSeconds);
  let rows: ShotOrderRow[];
  const rowOf = (entry: Entry, index: number, timing: Pick<ShotOrderRow, "audioStart" | "audioEnd" | "durationSeconds" | "sceneNumber">): ShotOrderRow => ({
    id: entry.key, label: entry.label, index, ...timing, panelId: entry.shot?.storyboardPanelId ?? null,
    still: !!entry.shot?.keyframe, clip: !!entry.shot?.clip, takes: entry.shot ? takesOf(entry.shot) : 0, made: entry.made,
    ...(mode && entry.shot?.clipEdit ? { clipEdit: structuredClone(entry.shot.clipEdit) } : {}),
  });
  if (sameSet) {
    const patches = planShotReorder(project.shots, film.map((entry) => entry.key), mode);
    rows = patches.map((patch) => rowOf(find(patch.shotId)!, patch.index, { audioStart: patch.audioStart, audioEnd: patch.audioEnd, durationSeconds: patch.durationSeconds, sceneNumber: patch.sceneNumber ?? null }));
  } else {
    rows = film.map((entry, index) => rowOf(entry, index, { audioStart: entry.audioStart, audioEnd: entry.audioEnd, durationSeconds: entry.durationSeconds, sceneNumber: entry.sceneNumber }));
    if (scored) {
      const timed = rows.filter(ranged);
      const crossed = timed.findIndex((row, at) => at > 0 && row.audioStart! < timed[at - 1].audioEnd! - 1e-6);
      if (crossed > 0) return { ok: false, error: `On a cut laid on the song the shots keep their slots of it, so ${nn(timed[crossed].index + 1)} “${timed[crossed].label}” cannot play before the slot of the shot ahead of it ends. Move shots in a proposal of their own.` };
    }
  }
  if (mode) {
    try { planEditedTimeline(film.map((entry) => ({ id: entry.key, clip: entry.shot?.clip ?? null, clipRunId: entry.shot?.clipRunId ?? null, clipEdit: entry.shot?.clipEdit ?? null })), mode); }
    catch (error) { return { ok: false, error: `The edited cut would not play: ${error instanceof Error ? error.message : String(error)}` }; }
  }

  /* THE BOARD. On a Film its panels are the plan's and stay; on any other board they follow the Shots. */
  let panels = source.panels;
  if (board && !filmBoard && panels) {
    const follow = rows.map((row) => row.panelId).filter((id, at, all): id is string => !!id && panelsById.has(id) && all.indexOf(id) === at);
    const followers = new Set(follow);
    let next = 0;
    panels = panels.map((id) => followers.has(id) ? follow[next++] : id);
  }
  const filmCarried = filmBoard ? film.flatMap((entry) => {
    if (!planned(entry)) return [];
    const metadata = parseFilmPanelMetadata(panelsById.get(entry.shot!.storyboardPanelId!)!.film);
    return metadata && canonical(metadata) !== canonical(entry.shot!.film ?? null) ? [entry.key] : [];
  }) : [];
  const orderChanged = rows.length !== source.shots.length || rows.some((row, at) => row.id !== source.shots[at].id);
  const previewBin: ShotOrderBinRow[] = bin.map(({ entry, place, leftAt }) => ({ id: entry.key, label: entry.label, place,
    still: !!entry.shot?.keyframe, clip: !!entry.shot?.clip, takes: entry.shot ? takesOf(entry.shot) : 0, leftAt }));
  const preview: ShotOrderProposal["preview"] = {
    shots: rows, bin: previewBin, panels,
    originalShotOrder: source.originalShotOrder ?? (orderChanged ? source.shots.map((row) => row.id) : null),
    filmCarried,
    consequences: shotOrderConsequences(project, source, rows, previewBin, panels, filmCarried),
  };
  const unchanged = !orderChanged && rows.every((row, at) => canonical({ ...row, still: 0, clip: 0, takes: 0 }) === canonical({ ...source.shots[at], still: 0, clip: 0, takes: 0 }))
    && previewBin.length === source.bin.length && canonical(panels) === canonical(source.panels) && filmCarried.length === 0;
  if (unchanged) return { ok: false, error: followed ? "The Shots already play in the plan's order, each with its plan's place." : "This changes nothing: the Shots already stand that way." };
  return { ok: true, source, preview, summary };
}

/** Every consequence of the change, each kept and marked, never cleared (spec §2.2, §2.4). */
function shotOrderConsequences(project: Project, source: ShotOrderLayout, rows: readonly ShotOrderRow[], bin: readonly ShotOrderBinRow[], panels: readonly string[] | null, filmCarried: readonly string[]): ShotOrderConsequence[] {
  const out: ShotOrderConsequence[] = [];
  const before = new Map(source.shots.map((row) => [row.id, row])), after = new Map(rows.map((row) => [row.id, row]));
  const wasBinned = new Set(source.bin.map((row) => row.id));
  const label = (id: string) => (after.get(id) ?? before.get(id) ?? bin.find((row) => row.id === id))?.label ?? "a shot";
  const at = (row: ShotOrderRow) => `${nn(row.index + 1)} “${row.label}”`;
  for (const row of source.shots) if (!after.has(row.id)) {
    out.push({ kind: "leaves", shot: row.id, text: `${at(row)} leaves the film for the Out of the film bin, ${mediaWords(row)}. Nothing is deleted; Put back returns it.` });
    if (ranged(row)) out.push({ kind: "song", shot: row.id, text: `Its part of the song, ${secondsText(row.audioStart!)}–${secondsText(row.audioEnd!)}, has no shot until one is put there.` });
  }
  for (const row of rows) {
    const was = before.get(row.id);
    if (!was && wasBinned.has(row.id)) out.push({ kind: "returns", shot: row.id, text: `${at(row)} comes back into the film, ${mediaWords(row)}.` });
    if (row.made) out.push({ kind: "new", shot: row.id, text: row.made.kind === "insert" ? `A new shot at ${at(row)}: no words yet, no still, no clip. It needs its words and a still.`
      : row.made.kind === "duplicate" ? `A new shot at ${at(row)} with the words of “${label(row.made.from!)}”: no still, no clip, no takes. It needs its own still.`
        : `A new shot at ${at(row)} holds the last ${secondsText(row.durationSeconds)} of “${label(row.made.from!)}” with its words, and needs a still; “${label(row.made.from!)}” keeps its still and its takes.` });
    if (was && was.durationSeconds !== row.durationSeconds && row.clip) out.push({ kind: "hold", shot: row.id, text: `${at(row)}'s clip was made for ${secondsText(was.durationSeconds)}; it now holds ${secondsText(row.durationSeconds)}. The clip is kept and reads out of date; a new take at the new hold is made on Motion.` });
  }
  /* A bridge or an edited landing reads its neighbour: say when the neighbour changes. */
  const orderBefore = source.shots.map((row) => row.id), orderAfter = rows.map((row) => row.id);
  for (const shot of project.shots) {
    const from = orderBefore.indexOf(shot.id), to = orderAfter.indexOf(shot.id);
    if (to < 0) continue;
    const landing = shot.clipLanding && shot.clipLanding.clipRunId === shot.clipRunId ? shot.clipLanding.shotId : null;
    if (landing && orderBefore[from + 1] === landing && orderAfter[to + 1] !== landing) out.push({ kind: "bridge", shot: shot.id, text: `${at(rows[to])}'s bridge clip lands on “${label(landing)}”, which would no longer follow it. The bridge is kept and reads "landing changed".` });
    const opening = shot.keyframeOpening && shot.keyframeOpening.keyframeRunId === shot.keyframeRunId ? shot.keyframeOpening.shotId : null;
    if (opening && orderBefore[from - 1] === opening && orderAfter[to - 1] !== opening) out.push({ kind: "landing", shot: shot.id, text: `${at(rows[to])}'s still was edited from “${label(opening)}”'s, which would no longer come right before it. The still is kept and reads out of date.` });
  }
  const board = project.storyboardBoard;
  if (board && panels && source.panels && canonical(panels) !== canonical(source.panels)) {
    const moved = panels.filter((id, index) => source.panels![index] !== id).length;
    out.push({ kind: "panels", shot: null, text: `The board's panels follow the Shots: ${moved} panel${moved === 1 ? " moves" : "s move"}, so the board and the film play in one order.` });
    if (board.approvedAt || board.approval) out.push({ kind: "approval", shot: null, text: "The board's approval goes out of date with its new order: approve it again before the next Build." });
  }
  if (board && hasFilmBoardPanels(board)) {
    /* A Shot takes its plan place when its order among the Shots that stay changes, not when it only shifts along. */
    const kept = (ids: readonly string[]) => ids.filter((id) => before.has(id) && after.has(id));
    const rankBefore = kept(source.shots.map((row) => row.id)), rankAfter = kept(rows.map((row) => row.id));
    const placed = rows.filter((row) => row.panelId && before.has(row.id) && rankBefore.indexOf(row.id) !== rankAfter.indexOf(row.id)).length;
    if (placed || filmCarried.length) out.push({ kind: "plan", shot: null, text: `On a Film the Shots play in the plan's order${placed ? `: ${placed} Shot${placed === 1 ? " takes its" : "s take their"} plan place${placed === 1 ? "" : "s"}` : ""}${filmCarried.length ? `${placed ? ", and" : ":"} ${filmCarried.length} Shot${filmCarried.length === 1 ? "'s" : "s'"} plan address${filmCarried.length === 1 ? " is" : "es are"} brought up to date from ${filmCarried.length === 1 ? "its panel" : "their panels"}` : ""}. Their words, seeds, stills and clips do not change; the board's refresh brings new words.` });
  }
  return out;
}

/** The reason a proposal states: what was asked, in the artist's words, and what never changes. */
function shotOrderReason(origin: ShotOrderOrigin, summary: readonly string[], project: Project, ops: readonly ShotOrderOp[]): string {
  const single = ops.length === 1 && ops[0].op === "move" ? ops[0] : null;
  if (origin === "director" && single) {
    const shot = project.shots.find((row) => row.id === single.shot)!, from = [...project.shots].sort((a, b) => a.index - b.index).indexOf(shot);
    return `You requested “${shot.label}” one position ${single.index < from ? "earlier" : "later"}. Every Shot keeps its stills, clips and takes; nothing renders.`;
  }
  const lead = origin === "plan" ? "Your built Shots follow the plan. " : "";
  return `${lead}${summary.join(" ")} Every Shot keeps its stills, clips and takes; nothing renders.`.trim();
}

/** A complete proposal, or `DirectorProposalError` with the plan's own reason. Nothing is written here. */
export function createShotOrderProposal(project: Project, ops: readonly ShotOrderOp[], origin: ShotOrderOrigin, id: string, createdAt: string, context: ShotOrderContext = {}): ShotOrderProposal {
  const plan = planShotOrderChange(project, ops, context);
  if (!plan.ok) throw new DirectorProposalError(plan.error, /must be a list|malformed fields|not a change/.test(plan.error) ? 400 : 409);
  const proposal: ShotOrderProposal = { version: 2, id, projectId: project.id, action: "shot-order", ops: structuredClone([...ops]) as ShotOrderOp[], origin,
    reason: shotOrderReason(origin, plan.summary, project, ops), createdAt, source: plan.source, preview: plan.preview, decision: null };
  if (!parseShotOrderProposal(proposal as unknown as Record<string, unknown>)) throw new DirectorProposalError("The current film cannot form a complete Shot order preview.");
  return proposal;
}

/** Still the project the preview was made from, and still the same preview: anything else is stale, never merged. */
export function shotOrderProposalMatches(project: Project, proposal: ShotOrderProposal, context: ShotOrderContext = {}): boolean {
  try {
    if (project.id !== proposal.projectId) return false;
    const plan = planShotOrderChange(project, proposal.ops, context);
    return plan.ok && canonical(plan.source) === canonical(proposal.source) && canonical(plan.preview) === canonical(proposal.preview);
  } catch { return false; }
}

/** The Director's "one place earlier or later", as a version-2 move. */
export function directorReorderOps(project: Project, requested: DirectorReorderRequest): ShotOrderOp[] {
  const order = [...project.shots].sort((a, b) => a.index - b.index).map((shot) => shot.id), at = order.indexOf(requested.shotId);
  if (at < 0) throw new DirectorProposalError("The selected shot no longer exists.", 404);
  const index = at + (requested.direction === "earlier" ? -1 : 1);
  if (index < 0 || index >= order.length) throw new DirectorProposalError("That shot is already at this end of the cut.");
  return [{ op: "move", shot: requested.shotId, index }];
}

/** A proposal's own words for its history and its card: the v1 request or the v2 operations. */
export function directorProposalTitle(proposal: DirectorReorderProposal): string {
  if (proposal.version === 1) return proposal.source.shots.find((row) => row.id === proposal.requested.shotId)?.label ?? proposal.requested.shotId;
  const shot = proposal.ops.map((op) => "shot" in op ? op.shot : null).find((id): id is string => !!id);
  const named = shot ? [...proposal.source.shots, ...proposal.source.bin].find((row) => row.id === shot)?.label : null;
  return proposal.origin === "plan" ? "the Shots follow the plan" : `${named ?? "the film"}${proposal.ops.length > 1 ? ` and ${proposal.ops.length - 1} more` : ""}`;
}
/** The one Shot a proposal is about, when it is about one (its ledger row names it). */
export function directorProposalShotId(proposal: DirectorReorderProposal): string | null {
  if (proposal.version === 1) return proposal.requested.shotId;
  const shot = proposal.ops.map((op) => "shot" in op ? op.shot : null).find((id): id is string => !!id && !id.startsWith("new-"));
  return shot ?? null;
}
