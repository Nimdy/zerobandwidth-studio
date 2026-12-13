import type { ComfyRef } from "./types";
import {
  parseTimelineEdit, parseTimelineEditSource, timelineEditDurationFrames, timelineEditHandleError,
  timelineEditMix, timelineEditRetainedFrames,
  type TimelineEdit, type TimelineEditPlanEntry, type TimelineEditSource,
} from "./timeline-edit";

/** Frozen source bytes. Audio-only native frames are decoded per-channel sample frames. */
export interface EditSource extends TimelineEditSource {
  readonly id: string;
  readonly label: string;
  readonly kind: "video" | "audio";
  readonly shotId: string | null;
  readonly hasAudio: boolean;
}
export interface EditTrack {
  readonly id: string;
  readonly kind: "video" | "audio";
  readonly label: string;
  readonly order: number;
  readonly muted: boolean;
  readonly solo: boolean;
  readonly locked: boolean;
  readonly gain: number;
  /** P6: this sound track ducks under every clip placed on `by` (spec §4.5 "Mixer"). Absent: it never ducks. */
  readonly duck?: EditDuck;
}
/**
 * DUCKING BY PLACEMENT (P6, spec §4.5): while any clip plays on one of the `by` tracks, this track's gain is multiplied by
 * `gain`, ramping linearly over `rampFrames` output frames before the clip starts and after it ends, so the voice is never
 * under a ramp. Decided by where clips are placed, never by measuring loudness, so the preview's sampler and the export's
 * filter compute the same number at every frame.
 */
export interface EditDuck { readonly by: readonly string[]; readonly gain: number; readonly rampFrames: number }
/** P6, spec §4.6: text drawn over the picture at export and in the preview, never in a prompt. */
export type EditTitleKind = "title" | "lower-third" | "end-card" | "caption";
export const EDIT_TITLE_KINDS: readonly EditTitleKind[] = ["title", "lower-third", "end-card", "caption"];
export interface EditTitle {
  readonly id: string;
  readonly kind: EditTitleKind;
  /** A picture track (V2 by default); its mute and solo hide the text as they hide pictures. */
  readonly trackId: string;
  /** The artist's words, exactly; a line break is a new line. */
  readonly text: string;
  /** Output frames. With an anchor this is kept equal to where the anchor puts it, so it holds its place if the clip goes. */
  readonly startFrame: number;
  readonly durationFrames: number;
  /** `#rrggbb`, from the look palette. */
  readonly color: string;
  /** A box behind the text, `#rrggbb`. */
  readonly background?: string;
  /** A linear fade in and out, in output frames. */
  readonly fadeFrames?: number;
  /** Travels with a clip (spec §4.1): its start is the clip's start plus this offset. */
  readonly anchor?: { readonly instanceId: string; readonly offsetFrames: number };
  /** A caption made from a voiced line: the shot and the Voice Library sample it speaks. */
  readonly line?: { readonly shotId: string; readonly voiceId: string };
}
export interface EditTransform {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface EditInstance {
  readonly id: string;
  readonly sourceId: string;
  readonly trackId: string;
  /** Placement, holds, fades and overlaps use output frames; In/Out use native source frames. */
  readonly startFrame: number;
  readonly inFrame: number;
  readonly outFrame: number;
  readonly holdFrames: number;
  readonly fadeInFrames: number;
  readonly fadeOutFrames: number;
  /** Internal curve origins preserve the exact envelope after a non-destructive split. */
  readonly fadeInOffsetFrames?: number;
  readonly fadeOutOffsetFrames?: number;
  readonly gain: number;
  readonly opacity: number;
  /** Real incoming source pre-roll, ending on startFrame, independently of ordinary fades. */
  readonly overlapFrames?: number;
  /** Output-canvas pixels. Absent means the complete output canvas. */
  readonly transform?: EditTransform;
  /** Shared group identity only: callers explicitly batch any linked commands. */
  readonly linkedId?: string;
  /**
   * RETIME BY REPEATING FRAMES (P5, no GPU): every native source frame is shown this many times as long, so 2 is 50 %
   * speed and 4 is 25 %. Picture only; absent means 100 %. Exact: the instance simply runs on a source clock this many
   * times slower, so In, Out, holds, handles and splits stay whole native frames.
   */
  readonly retimeRepeat?: number;
}
export interface EditSequence {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly sources: readonly EditSource[];
  readonly tracks: readonly EditTrack[];
  readonly instances: readonly EditInstance[];
  /** P6: titles, lower thirds, end cards and captions. Absent on every cut saved before them, and never added by a command that does not make one. */
  readonly titles?: readonly EditTitle[];
}
export type EditInstancePatch = Partial<Pick<EditInstance, "inFrame" | "outFrame" | "holdFrames" | "fadeInFrames" | "fadeOutFrames" | "gain" | "opacity" | "transform">>;
/** `duck: null` removes a track's ducking. */
export type EditTrackPatch = Partial<Pick<EditTrack, "label" | "order" | "muted" | "solo" | "locked" | "gain">> & { readonly duck?: EditDuck | null };
export type EditSequenceCommand =
  | { readonly kind: "insert"; readonly instance: EditInstance; readonly source?: EditSource }
  | { readonly kind: "update"; readonly instanceId: string; readonly patch: EditInstancePatch }
  | { readonly kind: "move"; readonly instanceId: string; readonly startFrame: number; readonly trackId?: string }
  | { readonly kind: "split"; readonly instanceId: string; readonly atFrame: number; readonly newId: string }
  | { readonly kind: "delete"; readonly instanceId: string; readonly ripple: boolean }
  | { readonly kind: "set-overlap"; readonly instanceId: string; readonly frames: number }
  | { readonly kind: "track-settings"; readonly trackId: string; readonly patch: EditTrackPatch }
  | { readonly kind: "rename"; readonly name: string }
  /** P6: a new track (A4 · SFX on a cut made before it existed). Its identity must be new. */
  | { readonly kind: "add-track"; readonly track: EditTrack }
  /** P6: put a title in, or replace the one with this id. */
  | { readonly kind: "title"; readonly title: EditTitle }
  | { readonly kind: "title-delete"; readonly titleId: string }
  | EditTrimCommand;
/**
 * THE TRIM AND EDIT COMMANDS (spec §4.1–4.2, P5). Each is one closed command, applied whole or refused whole, exact to
 * the native frame: `frames` on ripple-trim, roll and slip are NATIVE source frames of the named instance (samples for an
 * audio-only source), on slide OUTPUT frames. `linked` applies the same edit to the instance's linked partners (its
 * picture or sound). A ripple moves everything after the edit on the edited tracks, and whatever is linked to what
 * moved, so a shot's sound travels with its picture; nothing on other tracks moves.
 */
export type EditFit = "ripple" | "keep-length";
export type EditTrimCommand =
  /** Move one edge of an instance; everything after it ripples by the change. The other edge stays where it is. */
  | { readonly kind: "ripple-trim"; readonly instanceId: string; readonly edge: "in" | "out"; readonly frames: number; readonly linked?: boolean }
  /** Move the cut between an instance and the one that meets it: the first one's Out and the second one's In together. */
  | { readonly kind: "roll"; readonly instanceId: string; readonly frames: number; readonly linked?: boolean }
  /** Show a different stretch of the same take in the same place and length. */
  | { readonly kind: "slip"; readonly instanceId: string; readonly frames: number; readonly linked?: boolean }
  /** Move an instance along its track; the neighbours that meet it give or take the frames. */
  | { readonly kind: "slide"; readonly instanceId: string; readonly frames: number; readonly linked?: boolean }
  /**
   * Play another imported take in the same place. `ripple` keeps the In and moves what follows; `keep-length` keeps the cut.
   * `whole` (a take already cut to its shot, a multi-shot piece) starts it at its first frame instead of the old In, and
   * with `ripple` plays it to its last.
   */
  | { readonly kind: "swap-source"; readonly instanceId: string; readonly sourceId: string; readonly fit: EditFit; readonly linked?: boolean; readonly whole?: true }
  /** Retime the picture by repeating frames (1 is 100 %). */
  | { readonly kind: "retime"; readonly instanceId: string; readonly repeat: number; readonly fit: EditFit }
  /** Put new instances at their start frame: `insert` opens room (the magnetic spine); `overwrite` replaces what is there. */
  | { readonly kind: "place"; readonly mode: "insert" | "overwrite"; readonly instances: readonly EditInstance[]; readonly splitIds?: readonly string[] }
  /** Lift an instance and put it back right before another (or at the end), closing and opening the room on its track. */
  | { readonly kind: "rearrange"; readonly instanceId: string; readonly beforeId: string | null; readonly linked?: boolean };
export interface EditPlanEntry {
  readonly instance: EditInstance;
  readonly source: EditSource;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly prerollStartFrame: number;
  readonly retainedFrames: number;
  readonly edit: TimelineEdit;
}
export interface EditSequencePlan {
  readonly sequenceId: string;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly durationFrames: number;
  readonly tracks: readonly { readonly track: EditTrack; readonly entries: readonly EditPlanEntry[] }[];
}
export interface EditLayerSample {
  readonly instanceId: string;
  readonly trackId: string;
  readonly sourceId: string;
  readonly ref: ComfyRef;
  readonly sourceFrame: number;
  readonly sourceSeconds: number;
  readonly holding: boolean;
  /** Join weight. Audio gain already includes this value: never multiply it twice. */
  readonly weight: number;
  readonly gain: number;
  /** Ordinary fades and authored opacity, excluding join weight. */
  readonly opacity: number;
  readonly transform: EditTransform;
}
export interface EditSequenceSample {
  readonly frame: number;
  /** Mix weighted source layers within each track BEFORE compositing video tracks by order. */
  readonly video: readonly { readonly trackId: string; readonly order: number; readonly layers: readonly EditLayerSample[] }[];
  readonly audio: readonly EditLayerSample[];
}
export type EditSequenceErrorCode = "invalid-sequence" | "invalid-command" | "missing-source" | "missing-track" | "missing-instance" | "duplicate-id" | "source-immutable" | "incompatible-source" | "invalid-range" | "collision" | "missing-handles" | "locked-track" | "unaligned-split" | "not-adjacent";
export class EditSequenceError extends Error {
  readonly code: EditSequenceErrorCode;
  readonly instanceId: string | null;
  constructor(code: EditSequenceErrorCode, message: string, instanceId: string | null = null) {
    super(message);
    this.name = "EditSequenceError";
    this.code = code;
    this.instanceId = instanceId;
  }
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function keys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  return required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
function identity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}
function label(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value);
}
function frame(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) >= 0; }
function positive(value: unknown): value is number { return frame(value) && value > 0; }
function gain(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) && value >= 0; }
function opacity(value: unknown): value is number { return gain(value) && value <= 1; }
function kind(value: unknown): value is "video" | "audio" { return value === "video" || value === "audio"; }
/** The longest retime is 12.5 % (each native frame eight times); 1 is never stored. */
export const EDIT_RETIME_MAX_REPEAT = 8;
function repeat(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) >= 2 && (value as number) <= EDIT_RETIME_MAX_REPEAT; }
function delta(value: unknown): value is number { return Number.isSafeInteger(value) && value !== 0; }
function fit(value: unknown): value is EditFit { return value === "ripple" || value === "keep-length"; }
function transform(value: unknown): EditTransform | null {
  const row = object(value);
  return row && keys(row, ["x", "y", "width", "height"]) && Number.isSafeInteger(row.x) && Number.isSafeInteger(row.y) && positive(row.width) && positive(row.height)
    ? Object.freeze({ x: row.x as number, y: row.y as number, width: row.width, height: row.height }) : null;
}
function sourceMetadata(source: EditSource): TimelineEditSource {
  return { ref: source.ref, clipRunId: source.clipRunId, sha256: source.sha256, byteLength: source.byteLength,
    frameCount: source.frameCount, fpsNumerator: source.fpsNumerator, fpsDenominator: source.fpsDenominator };
}
/** The clock an instance runs on: its source's own, slowed by its retime (each native frame shown `retimeRepeat` times). */
function instanceClock(source: EditSource, instance: Pick<EditInstance, "retimeRepeat">): TimelineEditSource {
  const metadata = sourceMetadata(source);
  return instance.retimeRepeat === undefined ? metadata : { ...metadata, fpsDenominator: source.fpsDenominator * instance.retimeRepeat };
}
function parseSource(value: unknown): EditSource | null {
  const row = object(value);
  if (!row || !keys(row, ["id", "label", "kind", "shotId", "hasAudio", "ref", "clipRunId", "sha256", "byteLength", "frameCount", "fpsNumerator", "fpsDenominator"])
    || !identity(row.id) || !label(row.label) || !kind(row.kind) || (row.shotId !== null && !identity(row.shotId)) || typeof row.hasAudio !== "boolean"
    || (row.kind === "audio" && (!row.hasAudio || row.fpsDenominator !== 1))) return null;
  const metadata = parseTimelineEditSource(sourceMetadata(row as unknown as EditSource));
  return metadata ? Object.freeze({ ...metadata, id: row.id, label: row.label, kind: row.kind, shotId: row.shotId as string | null, hasAudio: row.hasAudio }) : null;
}
/** At most eight key tracks and ten seconds of ramp at 24 fps; the duck gain is below 1 (a duck that does not duck is absent). */
function duck(value: unknown): EditDuck | null {
  const row = object(value);
  if (!row || !keys(row, ["by", "gain", "rampFrames"]) || !Array.isArray(row.by) || !row.by.length || row.by.length > 8 || !row.by.every(identity)
    || new Set(row.by).size !== row.by.length || !gain(row.gain) || (row.gain as number) >= 1 || !frame(row.rampFrames) || (row.rampFrames as number) > 240) return null;
  return Object.freeze({ by: Object.freeze([...row.by as string[]]), gain: row.gain as number, rampFrames: row.rampFrames as number });
}
const HEX = /^#[0-9a-fA-F]{6}$/;
/** A title's words: one to 400 characters, line breaks allowed, no other control characters. */
function titleText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 400 && !/[\x00-\x09\x0b-\x1f\x7f]/.test(value);
}
function parseTitle(value: unknown): EditTitle | null {
  const row = object(value);
  if (!row || !keys(row, ["id", "kind", "trackId", "text", "startFrame", "durationFrames", "color"], ["background", "fadeFrames", "anchor", "line"])
    || !identity(row.id) || !EDIT_TITLE_KINDS.includes(row.kind as EditTitleKind) || !identity(row.trackId) || !titleText(row.text)
    || !frame(row.startFrame) || !positive(row.durationFrames) || typeof row.color !== "string" || !HEX.test(row.color)
    || (Object.hasOwn(row, "background") && (typeof row.background !== "string" || !HEX.test(row.background)))
    || (Object.hasOwn(row, "fadeFrames") && (!frame(row.fadeFrames) || (row.fadeFrames as number) * 2 > (row.durationFrames as number)))) return null;
  let anchor: EditTitle["anchor"], line: EditTitle["line"];
  if (Object.hasOwn(row, "anchor")) {
    const value = object(row.anchor);
    if (!value || !keys(value, ["instanceId", "offsetFrames"]) || !identity(value.instanceId) || !Number.isSafeInteger(value.offsetFrames)) return null;
    anchor = Object.freeze({ instanceId: value.instanceId, offsetFrames: value.offsetFrames as number });
  }
  if (Object.hasOwn(row, "line")) {
    const value = object(row.line);
    if (!value || !keys(value, ["shotId", "voiceId"]) || !identity(value.shotId) || !identity(value.voiceId)) return null;
    line = Object.freeze({ shotId: value.shotId, voiceId: value.voiceId });
  }
  return Object.freeze({ id: row.id, kind: row.kind as EditTitleKind, trackId: row.trackId, text: row.text, startFrame: row.startFrame, durationFrames: row.durationFrames,
    color: row.color, ...(Object.hasOwn(row, "background") ? { background: row.background as string } : {}),
    ...(Object.hasOwn(row, "fadeFrames") ? { fadeFrames: row.fadeFrames as number } : {}), ...(anchor ? { anchor } : {}), ...(line ? { line } : {}) });
}
function parseTrack(value: unknown): EditTrack | null {
  const row = object(value), ducking = row && Object.hasOwn(row, "duck") ? duck(row.duck) : undefined;
  if (!row || !keys(row, ["id", "kind", "label", "order", "muted", "solo", "locked", "gain"], ["duck"])
    || !identity(row.id) || !kind(row.kind) || !label(row.label) || !frame(row.order)
    || typeof row.muted !== "boolean" || typeof row.solo !== "boolean" || typeof row.locked !== "boolean" || !gain(row.gain) || ducking === null) return null;
  return Object.freeze({ id: row.id, kind: row.kind, label: row.label, order: row.order, muted: row.muted, solo: row.solo, locked: row.locked, gain: row.gain, ...(ducking ? { duck: ducking } : {}) });
}
function parseInstance(value: unknown): EditInstance | null {
  const row = object(value), placement = row?.transform === undefined ? undefined : transform(row.transform);
  if (!row || !keys(row, ["id", "sourceId", "trackId", "startFrame", "inFrame", "outFrame", "holdFrames", "fadeInFrames", "fadeOutFrames", "gain", "opacity"], ["overlapFrames", "transform", "linkedId", "fadeInOffsetFrames", "fadeOutOffsetFrames", "retimeRepeat"])
    || !identity(row.id) || !identity(row.sourceId) || !identity(row.trackId)
    || !frame(row.startFrame) || !frame(row.inFrame) || !positive(row.outFrame) || row.outFrame <= row.inFrame
    || !frame(row.holdFrames) || !frame(row.fadeInFrames) || !frame(row.fadeOutFrames) || !gain(row.gain) || !opacity(row.opacity)
    || (Object.hasOwn(row, "fadeInOffsetFrames") && !frame(row.fadeInOffsetFrames)) || (Object.hasOwn(row, "fadeOutOffsetFrames") && !frame(row.fadeOutOffsetFrames))
    || (Object.hasOwn(row, "overlapFrames") && !frame(row.overlapFrames))
    || (Object.hasOwn(row, "transform") && !placement) || (Object.hasOwn(row, "linkedId") && !identity(row.linkedId))
    || (Object.hasOwn(row, "retimeRepeat") && !repeat(row.retimeRepeat))) return null;
  return Object.freeze({ id: row.id, sourceId: row.sourceId, trackId: row.trackId, startFrame: row.startFrame,
    inFrame: row.inFrame, outFrame: row.outFrame, holdFrames: row.holdFrames, fadeInFrames: row.fadeInFrames, fadeOutFrames: row.fadeOutFrames, gain: row.gain, opacity: row.opacity,
    ...(Object.hasOwn(row, "overlapFrames") ? { overlapFrames: row.overlapFrames as number } : {}),
    ...(Object.hasOwn(row, "fadeInOffsetFrames") ? { fadeInOffsetFrames: row.fadeInOffsetFrames as number } : {}),
    ...(Object.hasOwn(row, "fadeOutOffsetFrames") ? { fadeOutOffsetFrames: row.fadeOutOffsetFrames as number } : {}),
    ...(placement ? { transform: placement } : {}), ...(Object.hasOwn(row, "linkedId") ? { linkedId: row.linkedId as string } : {}),
    ...(Object.hasOwn(row, "retimeRepeat") ? { retimeRepeat: row.retimeRepeat as number } : {}) });
}
function parseInstancePatch(value: unknown): EditInstancePatch | null {
  const row = object(value);
  if (!row || !Object.keys(row).length || !keys(row, [], ["inFrame", "outFrame", "holdFrames", "fadeInFrames", "fadeOutFrames", "gain", "opacity", "transform"])) return null;
  for (const key of ["inFrame", "holdFrames", "fadeInFrames", "fadeOutFrames"] as const) if (Object.hasOwn(row, key) && !frame(row[key])) return null;
  if ((Object.hasOwn(row, "outFrame") && !positive(row.outFrame)) || (Object.hasOwn(row, "gain") && !gain(row.gain)) || (Object.hasOwn(row, "opacity") && !opacity(row.opacity))) return null;
  const placement = Object.hasOwn(row, "transform") ? transform(row.transform) : undefined;
  if (placement === null) return null;
  return Object.freeze({ ...row, ...(placement ? { transform: placement } : {}) }) as EditInstancePatch;
}
function parseTrackPatch(value: unknown): EditTrackPatch | null {
  const row = object(value);
  if (!row || !Object.keys(row).length || !keys(row, [], ["label", "order", "muted", "solo", "locked", "gain", "duck"])) return null;
  if ((Object.hasOwn(row, "label") && !label(row.label)) || (Object.hasOwn(row, "order") && !frame(row.order)) || (Object.hasOwn(row, "gain") && !gain(row.gain))) return null;
  for (const key of ["muted", "solo", "locked"] as const) if (Object.hasOwn(row, key) && typeof row[key] !== "boolean") return null;
  const ducking = Object.hasOwn(row, "duck") && row.duck !== null ? duck(row.duck) : undefined;
  if (ducking === null) return null;
  return Object.freeze({ ...row, ...(ducking ? { duck: ducking } : {}) }) as EditTrackPatch;
}
function linkedFlag(row: Record<string, unknown>): boolean { return !Object.hasOwn(row, "linked") || typeof row.linked === "boolean"; }
function linkedField(row: Record<string, unknown>): { linked?: boolean } { return Object.hasOwn(row, "linked") ? { linked: row.linked as boolean } : {}; }
/** Closed runtime command parser shared by human controls and reviewed model proposals. */
export function parseEditSequenceCommand(value: unknown): EditSequenceCommand | null {
  const row = object(value);
  if (!row) return null;
  switch (row.kind) {
    case "insert": {
      const instance = parseInstance(row.instance), source = Object.hasOwn(row, "source") ? parseSource(row.source) : undefined;
      return keys(row, ["kind", "instance"], ["source"]) && instance && source !== null ? Object.freeze({ kind: "insert", instance, ...(source ? { source } : {}) }) : null;
    }
    case "update": {
      const patch = parseInstancePatch(row.patch);
      return keys(row, ["kind", "instanceId", "patch"]) && identity(row.instanceId) && patch ? Object.freeze({ kind: "update", instanceId: row.instanceId, patch }) : null;
    }
    case "move": return keys(row, ["kind", "instanceId", "startFrame"], ["trackId"]) && identity(row.instanceId) && frame(row.startFrame) && (!Object.hasOwn(row, "trackId") || identity(row.trackId))
      ? Object.freeze({ kind: "move", instanceId: row.instanceId, startFrame: row.startFrame, ...(Object.hasOwn(row, "trackId") ? { trackId: row.trackId as string } : {}) }) : null;
    case "split": return keys(row, ["kind", "instanceId", "atFrame", "newId"]) && identity(row.instanceId) && frame(row.atFrame) && identity(row.newId)
      ? Object.freeze({ kind: "split", instanceId: row.instanceId, atFrame: row.atFrame, newId: row.newId }) : null;
    case "delete": return keys(row, ["kind", "instanceId", "ripple"]) && identity(row.instanceId) && typeof row.ripple === "boolean"
      ? Object.freeze({ kind: "delete", instanceId: row.instanceId, ripple: row.ripple }) : null;
    case "set-overlap": return keys(row, ["kind", "instanceId", "frames"]) && identity(row.instanceId) && frame(row.frames)
      ? Object.freeze({ kind: "set-overlap", instanceId: row.instanceId, frames: row.frames }) : null;
    case "track-settings": {
      const patch = parseTrackPatch(row.patch);
      return keys(row, ["kind", "trackId", "patch"]) && identity(row.trackId) && patch ? Object.freeze({ kind: "track-settings", trackId: row.trackId, patch }) : null;
    }
    case "rename": return keys(row, ["kind", "name"]) && label(row.name) ? Object.freeze({ kind: "rename", name: row.name }) : null;
    case "ripple-trim": return keys(row, ["kind", "instanceId", "edge", "frames"], ["linked"]) && identity(row.instanceId) && (row.edge === "in" || row.edge === "out") && delta(row.frames) && linkedFlag(row)
      ? Object.freeze({ kind: "ripple-trim", instanceId: row.instanceId, edge: row.edge, frames: row.frames, ...linkedField(row) }) : null;
    case "roll": case "slip": case "slide": return keys(row, ["kind", "instanceId", "frames"], ["linked"]) && identity(row.instanceId) && delta(row.frames) && linkedFlag(row)
      ? Object.freeze({ kind: row.kind, instanceId: row.instanceId, frames: row.frames, ...linkedField(row) }) : null;
    case "swap-source": return keys(row, ["kind", "instanceId", "sourceId", "fit"], ["linked", "whole"]) && identity(row.instanceId) && identity(row.sourceId) && fit(row.fit) && linkedFlag(row)
      && (!Object.hasOwn(row, "whole") || row.whole === true)
      ? Object.freeze({ kind: "swap-source", instanceId: row.instanceId, sourceId: row.sourceId, fit: row.fit, ...linkedField(row), ...(row.whole === true ? { whole: true as const } : {}) }) : null;
    case "retime": return keys(row, ["kind", "instanceId", "repeat", "fit"]) && identity(row.instanceId) && (row.repeat === 1 || repeat(row.repeat)) && fit(row.fit)
      ? Object.freeze({ kind: "retime", instanceId: row.instanceId, repeat: row.repeat as number, fit: row.fit }) : null;
    case "place": {
      if (!keys(row, ["kind", "mode", "instances"], ["splitIds"]) || (row.mode !== "insert" && row.mode !== "overwrite") || !Array.isArray(row.instances)
        || !row.instances.length || row.instances.length > 8) return null;
      const instances = row.instances.map(parseInstance), splitIds = Object.hasOwn(row, "splitIds") ? row.splitIds : undefined;
      if (instances.some(value => !value) || (splitIds !== undefined && (!Array.isArray(splitIds) || splitIds.length > 16 || !splitIds.every(identity)))) return null;
      return Object.freeze({ kind: "place", mode: row.mode, instances: Object.freeze(instances as EditInstance[]), ...(splitIds ? { splitIds: Object.freeze([...splitIds as string[]]) } : {}) });
    }
    case "rearrange": return keys(row, ["kind", "instanceId", "beforeId"], ["linked"]) && identity(row.instanceId) && (row.beforeId === null || identity(row.beforeId)) && linkedFlag(row)
      ? Object.freeze({ kind: "rearrange", instanceId: row.instanceId, beforeId: row.beforeId as string | null, ...linkedField(row) }) : null;
    case "add-track": {
      const track = parseTrack(row.track);
      return keys(row, ["kind", "track"]) && track ? Object.freeze({ kind: "add-track", track }) : null;
    }
    case "title": {
      const title = parseTitle(row.title);
      return keys(row, ["kind", "title"]) && title ? Object.freeze({ kind: "title", title }) : null;
    }
    case "title-delete": return keys(row, ["kind", "titleId"]) && identity(row.titleId) ? Object.freeze({ kind: "title-delete", titleId: row.titleId }) : null;
    default: return null;
  }
}
function fail(code: EditSequenceErrorCode, message: string, instanceId: string | null = null): never { throw new EditSequenceError(code, message, instanceId); }
function unique(rows: readonly { readonly id: string }[]): boolean { return new Set(rows.map(row => row.id)).size === rows.length; }
function parseStructure(value: unknown): EditSequence | null {
  const row = object(value);
  if (!row || !keys(row, ["version", "id", "name", "fps", "width", "height", "sources", "tracks", "instances"], ["titles"]) || row.version !== 1
    || !identity(row.id) || !label(row.name) || !positive(row.fps) || row.fps > 60 || !positive(row.width) || !positive(row.height)
    || !Array.isArray(row.sources) || !Array.isArray(row.tracks) || !Array.isArray(row.instances)
    || (Object.hasOwn(row, "titles") && (!Array.isArray(row.titles) || row.titles.length > 500))) return null;
  const sources = row.sources.map(parseSource), tracks = row.tracks.map(parseTrack), instances = row.instances.map(parseInstance);
  const titles = Object.hasOwn(row, "titles") ? (row.titles as unknown[]).map(parseTitle) : undefined;
  if (sources.some(source => !source) || tracks.some(track => !track) || instances.some(instance => !instance) || titles?.some(title => !title)) return null;
  const sequence: EditSequence = Object.freeze({ version: 1, id: row.id, name: row.name, fps: row.fps, width: row.width, height: row.height,
    sources: Object.freeze(sources as EditSource[]), tracks: Object.freeze(tracks as EditTrack[]), instances: Object.freeze(instances as EditInstance[]),
    ...(titles ? { titles: Object.freeze(titles as EditTitle[]) } : {}) });
  return unique(sequence.sources) && unique(sequence.tracks) && unique(sequence.instances) && unique(sequence.titles ?? []) ? sequence : null;
}
/** Where an anchored title starts now: its clip's start plus its offset; a title whose clip is gone keeps its own frame. */
function titleStart(title: EditTitle, instances: readonly EditInstance[]): number {
  const anchor = title.anchor && instances.find(row => row.id === title.anchor!.instanceId);
  return anchor ? anchor.startFrame + title.anchor!.offsetFrames : title.startFrame;
}
/** Each title where it plays, in output frames, end exclusive. */
export function editTitleSpans(sequence: Pick<EditSequence, "titles" | "instances">): readonly { readonly title: EditTitle; readonly startFrame: number; readonly endFrame: number }[] {
  return (sequence.titles ?? []).map(title => { const startFrame = titleStart(title, sequence.instances); return { title, startFrame, endFrame: startFrame + title.durationFrames }; });
}
/** After every command: an anchored title's own frame follows its clip, and a title whose clip is gone keeps that frame and drops the anchor. */
function settleTitles(titles: readonly EditTitle[] | undefined, instances: readonly EditInstance[]): EditTitle[] | undefined {
  return titles?.map(title => {
    if (!title.anchor) return title;
    if (!instances.some(row => row.id === title.anchor!.instanceId)) { const { anchor: _gone, ...rest } = title; return rest; }
    return { ...title, startFrame: titleStart(title, instances) };
  });
}
function buildPlan(sequence: EditSequence): EditSequencePlan {
  const sources = new Map(sequence.sources.map(source => [source.id, source])), tracks = new Map(sequence.tracks.map(track => [track.id, track]));
  const entries = new Map<string, EditPlanEntry[]>();
  let durationFrames = 0;
  for (const instance of sequence.instances) {
    const source = sources.get(instance.sourceId), track = tracks.get(instance.trackId);
    if (!source) fail("missing-source", "The instance refers to a source that has not been imported.", instance.id);
    if (!track) fail("missing-track", "The instance refers to a missing track.", instance.id);
    if ((track.kind === "video" && source.kind !== "video") || (track.kind === "audio" && !source.hasAudio)) fail("incompatible-source", "This source cannot play on that track kind.", instance.id);
    if (track.kind === "audio" && instance.holdFrames !== 0) fail("invalid-range", "Audio instances cannot hold a source frame; use a timeline gap for silence.", instance.id);
    if (track.kind === "audio" && instance.retimeRepeat !== undefined) fail("invalid-range", "Sound plays at its own speed: only a picture can be retimed by repeating frames.", instance.id);
    const edit = parseTimelineEdit({ version: 1, source: instanceClock(source, instance), inFrame: instance.inFrame, outFrame: instance.outFrame,
      holdFrames: instance.holdFrames, outputFps: sequence.fps,
      ...(track.kind === "video" ? { videoOverlapFrames: instance.overlapFrames ?? 0 } : { audioOverlapFrames: instance.overlapFrames ?? 0 }) });
    if (!edit) fail("invalid-range", "The instance needs an available source range and a safely representable duration.", instance.id);
    const duration = timelineEditDurationFrames(edit), endFrame = instance.startFrame + duration;
    if (!Number.isSafeInteger(endFrame) || !Number.isSafeInteger(duration + (instance.fadeInOffsetFrames ?? 0)) || !Number.isSafeInteger(duration + (instance.fadeOutOffsetFrames ?? 0)))
      fail("invalid-range", "The placement or fade curve exceeds the safe timeline duration.", instance.id);
    if (!Number.isFinite(instance.gain * track.gain)) fail("invalid-range", "The combined track and instance gain must be finite.", instance.id);
    const entry = Object.freeze({ instance, source, startFrame: instance.startFrame, endFrame,
      prerollStartFrame: instance.startFrame - (instance.overlapFrames ?? 0), retainedFrames: timelineEditRetainedFrames(edit), edit });
    const group = entries.get(track.id) ?? [];
    group.push(entry); entries.set(track.id, group); durationFrames = Math.max(durationFrames, endFrame);
  }
  const plannedTracks = [...sequence.tracks].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)).map(track => {
    const group = (entries.get(track.id) ?? []).sort((a, b) => a.startFrame - b.startFrame || a.instance.id.localeCompare(b.instance.id));
    group.forEach((entry, index) => {
      const previous = group[index - 1], overlap = entry.instance.overlapFrames ?? 0;
      if (previous && previous.endFrame > entry.startFrame) fail("collision", "Instance bodies cannot overlap on one track. Use a separate track or an incoming pre-roll join.", entry.instance.id);
      if (overlap > 0 && (!previous || previous.endFrame !== entry.startFrame)) fail("missing-handles", "An incoming pre-roll join needs a contiguous outgoing instance on this track.", entry.instance.id);
      const error = timelineEditHandleError(entry.edit, previous ? previous.endFrame - previous.startFrame : 0);
      if (error) fail("missing-handles", error, entry.instance.id);
    });
    return Object.freeze({ track, entries: Object.freeze(group) });
  });
  for (const track of sequence.tracks) if (track.duck) {
    if (track.kind !== "audio") fail("invalid-range", "Only a sound track can duck.");
    for (const id of track.duck.by) if (id === track.id || tracks.get(id)?.kind !== "audio") fail("missing-track", "A track ducks under other sound tracks of this sequence.");
  }
  /* Titles play on a picture track; an end card after the last clip lengthens the sequence (it plays over black). */
  for (const span of editTitleSpans(sequence)) {
    if (tracks.get(span.title.trackId)?.kind !== "video") fail("missing-track", "A title plays on a picture track of this sequence.");
    if (span.startFrame < 0 || !Number.isSafeInteger(span.endFrame)) fail("invalid-range", "The title would start before the sequence or end beyond a safe length.");
    durationFrames = Math.max(durationFrames, span.endFrame);
  }
  return Object.freeze({ sequenceId: sequence.id, fps: sequence.fps, width: sequence.width, height: sequence.height, durationFrames, tracks: Object.freeze(plannedTracks) });
}
/** Invalid persisted input stays invalid; no repair, metadata inference, or silent clamping. */
export function parseEditSequence(value: unknown): EditSequence | null {
  const sequence = parseStructure(value);
  if (!sequence) return null;
  try { buildPlan(sequence); return sequence; } catch (error) { if (error instanceof EditSequenceError) return null; throw error; }
}
export function planEditSequence(value: EditSequence): EditSequencePlan {
  const sequence = parseStructure(value);
  if (!sequence) fail("invalid-sequence", "The edit sequence has an invalid or unknown field.");
  return buildPlan(sequence);
}
function unlocked(sequence: EditSequence, trackId: string): void {
  const track = sequence.tracks.find(row => row.id === trackId);
  if (!track) fail("missing-track", "Choose an existing track.");
  if (track.locked) fail("locked-track", "Unlock this track before changing its instances.");
}
/** An existing instance's plan entry; it exists because the command's target was found. */
function entryIn(plan: EditSequencePlan, id: string): EditPlanEntry {
  const entry = plan.tracks.flatMap(row => row.entries).find(row => row.instance.id === id);
  if (!entry) fail("missing-instance", "The selected edit instance no longer exists.", id);
  return entry;
}
function trackGroup(plan: EditSequencePlan, trackId: string): readonly EditPlanEntry[] {
  return plan.tracks.find(row => row.track.id === trackId)?.entries ?? [];
}
/** The instance that meets this one's end on its own track, if any. */
function meetingNext(plan: EditSequencePlan, entry: EditPlanEntry): EditPlanEntry | null {
  const group = trackGroup(plan, entry.instance.trackId), next = group[group.indexOf(entry) + 1];
  return next && next.startFrame === entry.endFrame ? next : null;
}
function meetingPrevious(plan: EditSequencePlan, entry: EditPlanEntry): EditPlanEntry | null {
  const group = trackGroup(plan, entry.instance.trackId), previous = group[group.indexOf(entry) - 1];
  return previous && previous.endFrame === entry.startFrame ? previous : null;
}
/** Output frames that `length` native frames last on this clock: ceil once onto the output grid, as the plan does. */
function outputFramesFor(clock: TimelineEditSource, fps: number, length: number): number {
  const numerator = BigInt(length) * BigInt(clock.fpsDenominator) * BigInt(fps), denominator = BigInt(clock.fpsNumerator);
  return Number((numerator + denominator - BigInt(1)) / denominator);
}
/** The most native frames that fit within `frames` output frames on this clock. */
function nativeFramesWithin(clock: TimelineEditSource, fps: number, frames: number): number {
  return frames <= 0 ? 0 : Number(BigInt(frames) * BigInt(clock.fpsNumerator) / (BigInt(clock.fpsDenominator) * BigInt(fps)));
}
/** A native length lasting EXACTLY `frames` output frames on this clock, the one nearest `estimate`; null when none does. */
function nativeLengthLasting(clock: TimelineEditSource, fps: number, frames: number, estimate: number): number | null {
  if (frames <= 0) return null;
  const step = BigInt(clock.fpsDenominator) * BigInt(fps), numerator = BigInt(clock.fpsNumerator);
  const low = Number(BigInt(frames - 1) * numerator / step) + 1, high = Number(BigInt(frames) * numerator / step);
  return low > high ? null : Math.max(low, Math.min(high, Math.round(estimate)));
}
/** How many native frames an output-frame change is on this clock (fractional; callers pick the exact length). */
function nativeEstimate(clock: TimelineEditSource, fps: number, frames: number): number {
  return frames * clock.fpsNumerator / (clock.fpsDenominator * fps);
}
function durationOf(sequence: EditSequence, instance: EditInstance): number {
  const source = sequence.sources.find(row => row.id === instance.sourceId);
  if (!source) fail("missing-source", "The instance refers to a source that has not been imported.", instance.id);
  const edit = parseTimelineEdit({ version: 1, source: instanceClock(source, instance), inFrame: instance.inFrame, outFrame: instance.outFrame, holdFrames: instance.holdFrames, outputFps: sequence.fps });
  if (!edit) fail("invalid-range", "The instance needs an available source range and a safely representable duration.", instance.id);
  return timelineEditDurationFrames(edit);
}
/** The instance and, when linked, its partners (its picture or its sound). Every one must be on an unlocked track. */
function editTargets(sequence: EditSequence, target: EditInstance, linked: boolean | undefined): EditInstance[] {
  const rows = [target, ...(linked && target.linkedId ? sequence.instances.filter(row => row.id !== target.id && row.linkedId === target.linkedId) : [])];
  for (const row of rows) unlocked(sequence, row.trackId);
  return rows;
}
/** Linked partners move by the same native frames only when their sources share a clock. */
function sameClock(plan: EditSequencePlan, rows: readonly EditInstance[]): void {
  const [first, ...rest] = rows.map(row => entryIn(plan, row.id).source);
  if (rest.some(source => source.fpsNumerator * first.fpsDenominator !== first.fpsNumerator * source.fpsDenominator))
    fail("invalid-command", "Linked sources run on different native clocks. Turn Link off (⌘L) to edit them one at a time.");
}
/**
 * THE RIPPLE: everything at or after each point on its track moves by `by` output frames, and so does whatever is linked to
 * what moves (a shot's sound travels with its picture). Nothing else moves; a locked track refuses.
 */
function rippleFrom(sequence: EditSequence, instances: readonly EditInstance[], points: readonly { readonly trackId: string; readonly from: number }[], by: number, exclude: ReadonlySet<string>): EditInstance[] {
  if (!by) return [...instances];
  const moving = new Set(instances.filter(row => !exclude.has(row.id) && points.some(point => point.trackId === row.trackId && row.startFrame >= point.from)).map(row => row.id));
  const groups = new Set(instances.filter(row => moving.has(row.id) && row.linkedId).map(row => row.linkedId));
  for (const row of instances) if (!exclude.has(row.id) && row.linkedId && groups.has(row.linkedId)) moving.add(row.id);
  for (const row of instances) if (moving.has(row.id)) {
    unlocked(sequence, row.trackId);
    if (row.startFrame + by < 0) fail("invalid-range", "There is no room before the start of the sequence.", row.id);
  }
  return instances.map(row => moving.has(row.id) ? { ...row, startFrame: row.startFrame + by } : row);
}
/** Split one planned instance at an output frame, exactly on a native boundary (or inside its hold). */
function splitPieces(sequence: EditSequence, entry: EditPlanEntry, atFrame: number, newId: string): [EditInstance, EditInstance] {
  const target = entry.instance, local = atFrame - entry.startFrame;
  const duration = entry.endFrame - entry.startFrame;
  if (local <= 0 || local >= duration) fail("invalid-range", "Split strictly inside the selected instance.", target.id);
  let left: EditInstance, right: EditInstance;
  if (local < entry.retainedFrames) {
    const numerator = BigInt(local) * BigInt(entry.edit.source.fpsNumerator), denominator = BigInt(sequence.fps) * BigInt(entry.edit.source.fpsDenominator);
    if (numerator % denominator !== BigInt(0)) fail("unaligned-split", "This output frame is between native source frames. Choose an exact native-frame boundary.", target.id);
    const cut = target.inFrame + Number(numerator / denominator);
    left = { ...target, outFrame: cut, holdFrames: 0 };
    right = { ...target, id: newId, startFrame: atFrame, inFrame: cut, overlapFrames: 0 };
  } else {
    const oneFrame = parseTimelineEdit({ ...entry.edit, inFrame: target.outFrame - 1, holdFrames: 0 })!;
    const remaining = duration - local, movingFrames = timelineEditRetainedFrames(oneFrame);
    if (remaining < movingFrames) fail("unaligned-split", "The remaining hold is shorter than one native source frame on this output grid.", target.id);
    left = { ...target, holdFrames: local - entry.retainedFrames };
    right = { ...target, id: newId, startFrame: atFrame, inFrame: target.outFrame - 1, holdFrames: remaining - movingFrames, overlapFrames: 0 };
  }
  left = { ...left, fadeOutOffsetFrames: (target.fadeOutOffsetFrames ?? 0) + duration - local };
  right = { ...right, fadeInOffsetFrames: (target.fadeInOffsetFrames ?? 0) + local,
    ...(target.linkedId ? { linkedId: `${target.linkedId}:split:${atFrame}` } : {}) };
  return [left, right];
}
const replaceRows = (instances: readonly EditInstance[], changed: ReadonlyMap<string, EditInstance>) => instances.map(row => changed.get(row.id) ?? row);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function rippleTrim(sequence: EditSequence, plan: EditSequencePlan, instances: readonly EditInstance[], target: EditInstance, command: Extract<EditTrimCommand, { kind: "ripple-trim" }>): EditInstance[] {
  const targets = editTargets(sequence, target, command.linked);
  sameClock(plan, targets);
  const changed = new Map<string, EditInstance>();
  for (const row of targets) {
    const entry = entryIn(plan, row.id);
    const inFrame = command.edge === "in" ? row.inFrame + command.frames : row.inFrame, outFrame = command.edge === "out" ? row.outFrame + command.frames : row.outFrame;
    if (inFrame < 0) fail("missing-handles", `The take has only ${plural(row.inFrame, "frame")} before In; this trim needs ${-command.frames}.`, row.id);
    if (outFrame > entry.source.frameCount) fail("missing-handles", `The take ends ${plural(entry.source.frameCount - row.outFrame, "frame")} after Out; this trim needs ${command.frames}. Hold the last frame instead, or make a longer take.`, row.id);
    if (outFrame <= inFrame) fail("invalid-range", "A trim must leave at least one native frame.", row.id);
    changed.set(row.id, { ...row, inFrame, outFrame });
  }
  const head = entryIn(plan, target.id), after = changed.get(target.id)!;
  const by = outputFramesFor(head.edit.source, sequence.fps, after.outFrame - after.inFrame) + after.holdFrames - (head.endFrame - head.startFrame);
  return rippleFrom(sequence, replaceRows(instances, changed), targets.map(row => ({ trackId: row.trackId, from: entryIn(plan, row.id).endFrame })), by, new Set(changed.keys()));
}

function roll(sequence: EditSequence, plan: EditSequencePlan, instances: readonly EditInstance[], target: EditInstance, command: Extract<EditTrimCommand, { kind: "roll" }>): EditInstance[] {
  const targets = editTargets(sequence, target, command.linked);
  sameClock(plan, targets);
  const headNext = meetingNext(plan, entryIn(plan, target.id));
  if (!headNext) fail("not-adjacent", "Roll moves a cut between two instances that meet. Nothing meets this one's end.", target.id);
  const changed = new Map<string, EditInstance>();
  for (const row of targets) {
    const entry = entryIn(plan, row.id), next = meetingNext(plan, entry);
    if (!next || (row.id !== target.id && (!next.instance.linkedId || next.instance.linkedId !== headNext.instance.linkedId)))
      fail("not-adjacent", "Its linked sound has no cut here to roll. Turn Link off (⌘L) to roll the picture alone.", row.id);
    unlocked(sequence, next.instance.trackId);
    const outFrame = row.outFrame + command.frames;
    if (outFrame > entry.source.frameCount) fail("missing-handles", `The outgoing take ends ${plural(entry.source.frameCount - row.outFrame, "frame")} after its Out; this roll needs ${command.frames}.`, row.id);
    if (outFrame <= row.inFrame) fail("invalid-range", "The roll would leave the outgoing instance with no frames.", row.id);
    const by = outputFramesFor(entry.edit.source, sequence.fps, outFrame - row.inFrame) + row.holdFrames - (entry.endFrame - entry.startFrame);
    const incoming = next.instance, retained = next.retainedFrames - by;
    if (retained <= 0) fail("invalid-range", "The roll would leave the incoming instance with no frames.", incoming.id);
    const length = nativeLengthLasting(next.edit.source, sequence.fps, retained, incoming.outFrame - incoming.inFrame - nativeEstimate(next.edit.source, sequence.fps, by));
    if (length === null) fail("unaligned-split", "This cut would fall between native frames of the incoming take. Roll by a different amount.", incoming.id);
    const inFrame = incoming.outFrame - length;
    if (inFrame < 0) fail("missing-handles", `The incoming take has only ${plural(incoming.inFrame, "frame")} before its In; this roll needs ${-inFrame + incoming.inFrame}.`, incoming.id);
    if (changed.has(incoming.id)) fail("invalid-command", "Two rolls would change the same instance.", incoming.id);
    changed.set(row.id, { ...row, outFrame });
    changed.set(incoming.id, { ...incoming, inFrame, startFrame: incoming.startFrame + by });
  }
  return replaceRows(instances, changed);
}

function slip(sequence: EditSequence, plan: EditSequencePlan, instances: readonly EditInstance[], target: EditInstance, command: Extract<EditTrimCommand, { kind: "slip" }>): EditInstance[] {
  const targets = editTargets(sequence, target, command.linked);
  sameClock(plan, targets);
  const changed = new Map<string, EditInstance>();
  for (const row of targets) {
    const source = entryIn(plan, row.id).source, inFrame = row.inFrame + command.frames, outFrame = row.outFrame + command.frames;
    if (inFrame < 0) fail("missing-handles", `The take has only ${plural(row.inFrame, "frame")} before In; this slip needs ${-command.frames}.`, row.id);
    if (outFrame > source.frameCount) fail("missing-handles", `The take ends ${plural(source.frameCount - row.outFrame, "frame")} after Out; this slip needs ${command.frames}.`, row.id);
    changed.set(row.id, { ...row, inFrame, outFrame });
  }
  return replaceRows(instances, changed);
}

function slide(sequence: EditSequence, plan: EditSequencePlan, instances: readonly EditInstance[], target: EditInstance, command: Extract<EditTrimCommand, { kind: "slide" }>): EditInstance[] {
  const targets = editTargets(sequence, target, command.linked), by = command.frames, changed = new Map<string, EditInstance>();
  const set = (row: EditInstance) => { if (changed.has(row.id)) fail("invalid-command", "Two slides would change the same instance.", row.id); changed.set(row.id, row); };
  for (const row of targets) {
    const entry = entryIn(plan, row.id), previous = meetingPrevious(plan, entry), next = meetingNext(plan, entry);
    if (row.startFrame + by < 0) fail("invalid-range", "There is no room before the start of the sequence.", row.id);
    set({ ...row, startFrame: row.startFrame + by });
    if (previous) {
      unlocked(sequence, previous.instance.trackId);
      const before = previous.instance, retained = previous.retainedFrames + by;
      if (retained <= 0) fail("invalid-range", "The slide would leave the instance before it with no frames.", before.id);
      const length = nativeLengthLasting(previous.edit.source, sequence.fps, retained, before.outFrame - before.inFrame + nativeEstimate(previous.edit.source, sequence.fps, by));
      if (length === null) fail("unaligned-split", "The cut before it would fall between native frames. Slide by a different amount.", before.id);
      if (before.inFrame + length > previous.source.frameCount) fail("missing-handles", `The take before it ends ${plural(previous.source.frameCount - before.outFrame, "frame")} after its Out; this slide needs ${before.inFrame + length - before.outFrame}.`, before.id);
      set({ ...before, outFrame: before.inFrame + length });
    }
    if (next) {
      unlocked(sequence, next.instance.trackId);
      const after = next.instance, retained = next.retainedFrames - by;
      if (retained <= 0) fail("invalid-range", "The slide would leave the instance after it with no frames.", after.id);
      const length = nativeLengthLasting(next.edit.source, sequence.fps, retained, after.outFrame - after.inFrame - nativeEstimate(next.edit.source, sequence.fps, by));
      if (length === null) fail("unaligned-split", "The cut after it would fall between native frames. Slide by a different amount.", after.id);
      if (after.outFrame - length < 0) fail("missing-handles", `The take after it has only ${plural(after.inFrame, "frame")} before its In; this slide needs ${length - after.outFrame + after.inFrame}.`, after.id);
      set({ ...after, inFrame: after.outFrame - length, startFrame: after.startFrame + by });
    }
  }
  return replaceRows(instances, changed);
}

function swapSource(sequence: EditSequence, plan: EditSequencePlan, instances: readonly EditInstance[], target: EditInstance, command: Extract<EditTrimCommand, { kind: "swap-source" }>): EditInstance[] {
  const source = sequence.sources.find(row => row.id === command.sourceId);
  if (!source) fail("missing-source", "Import that take into the sequence before using it.", target.id);
  if (target.sourceId === source.id) fail("invalid-command", "This instance already plays that take.", target.id);
  const targets = editTargets(sequence, target, command.linked), changed = new Map<string, EditInstance>();
  for (const row of targets) {
    const entry = entryIn(plan, row.id), video = sequence.tracks.find(candidate => candidate.id === row.trackId)!.kind === "video";
    if (video && source.kind !== "video") fail("incompatible-source", "A picture track plays only video takes.", row.id);
    if (!video && !source.hasAudio) fail("incompatible-source", "That take has no sound. Turn Link off (⌘L) to swap the picture alone; its old sound stays.", row.id);
    /* A whole take (a multi-shot piece) is already cut to its shot: from its first frame, and with ripple to its last. */
    const inFrame = command.whole ? 0 : Math.min(row.inFrame, source.frameCount - 1), clock = instanceClock(source, row);
    let outFrame: number, holdFrames = row.holdFrames;
    if (command.fit === "ripple") {
      outFrame = command.whole || row.outFrame >= entry.source.frameCount ? source.frameCount : Math.min(Math.max(row.outFrame, inFrame + 1), source.frameCount);
      if (command.whole) holdFrames = 0;
    }
    else {
      /* The same length exactly: as much of the new take as fits from the same In, and the rest a hold of its last frame (picture) or silence (sound). */
      const length = entry.endFrame - entry.startFrame, native = Math.min(nativeFramesWithin(clock, sequence.fps, length), source.frameCount - inFrame);
      if (native < 1) fail("invalid-range", "That take cannot fill this length from the same In.", row.id);
      outFrame = inFrame + native;
      holdFrames = video ? length - outputFramesFor(clock, sequence.fps, native) : 0;
    }
    changed.set(row.id, { ...row, sourceId: source.id, inFrame, outFrame, holdFrames });
  }
  const head = entryIn(plan, target.id), after = changed.get(target.id)!;
  const by = command.fit === "ripple" ? durationOf(sequence, after) - (head.endFrame - head.startFrame) : 0;
  return rippleFrom(sequence, replaceRows(instances, changed), targets.map(row => ({ trackId: row.trackId, from: entryIn(plan, row.id).endFrame })), by, new Set(changed.keys()));
}

function retime(sequence: EditSequence, plan: EditSequencePlan, instances: readonly EditInstance[], target: EditInstance, command: Extract<EditTrimCommand, { kind: "retime" }>): EditInstance[] {
  const entry = entryIn(plan, target.id);
  if (sequence.tracks.find(row => row.id === target.trackId)?.kind !== "video") fail("invalid-range", "Sound plays at its own speed: only a picture can be retimed by repeating frames.", target.id);
  if ((target.retimeRepeat ?? 1) === command.repeat) fail("invalid-command", "This picture already runs at that speed.", target.id);
  const { retimeRepeat: _previous, ...rest } = target;
  let next: EditInstance = command.repeat === 1 ? rest : { ...rest, retimeRepeat: command.repeat };
  const length = entry.endFrame - entry.startFrame;
  if (command.fit === "keep-length") {
    /* The cut keeps its length: the frames that fit at the new speed, and its hold (at least as long as it was) after them. */
    const clock = instanceClock(entry.source, next);
    const native = Math.min(nativeFramesWithin(clock, sequence.fps, length - target.holdFrames), entry.source.frameCount - target.inFrame);
    if (native < 1) fail("invalid-range", "At that speed not one native frame fits this length. Ripple instead, or shorten its hold.", target.id);
    next = { ...next, outFrame: target.inFrame + native, holdFrames: length - outputFramesFor(clock, sequence.fps, native) };
  }
  const by = durationOf(sequence, next) - length;
  return rippleFrom(sequence, replaceRows(instances, new Map([[target.id, next]])), [{ trackId: target.trackId, from: entry.endFrame }], by, new Set([target.id]));
}

function place(sequence: EditSequence, existing: readonly EditInstance[], command: Extract<EditTrimCommand, { kind: "place" }>): EditInstance[] {
  const placed = command.instances, at = placed[0].startFrame, ids = [...(command.splitIds ?? [])];
  if (placed.some(row => row.startFrame !== at) || new Set(placed.map(row => row.trackId)).size !== placed.length)
    fail("invalid-command", "Place one instance per track, all at the same frame.");
  for (const row of placed) {
    unlocked(sequence, row.trackId);
    if (existing.some(other => other.id === row.id) || ids.includes(row.id) || placed.filter(other => other.id === row.id).length > 1) fail("duplicate-id", "Choose a new instance identity.", row.id);
  }
  if (new Set(ids).size !== ids.length || ids.some(id => existing.some(row => row.id === id))) fail("duplicate-id", "Each split needs a new instance identity.");
  const nextId = () => ids.shift() ?? fail("invalid-command", "This edit cuts through a clip and needs a new identity for the piece after the cut.");
  let instances = [...existing];
  const planOf = () => buildPlan({ ...sequence, instances });
  const cut = (id: string, frame: number, newId: string): string => {
    const [left, right] = splitPieces(sequence, entryIn(planOf(), id), frame, newId);
    instances = instances.flatMap(row => row.id === id ? [left, right] : [row]);
    return right.id;
  };
  const tracks = new Set(placed.map(row => row.trackId));
  if (command.mode === "insert") {
    /* Cut every instance the insert point falls inside, on the placed tracks and their linked partners, so both halves keep their sound. */
    /* The placed tracks' clips first, then their partners: the split identities are consumed in that order. */
    const straddling = planOf().tracks.flatMap(row => row.entries).filter(entry => entry.startFrame < at && entry.endFrame > at)
      .sort((a, b) => Number(!tracks.has(a.instance.trackId)) - Number(!tracks.has(b.instance.trackId)));
    const groups = new Set(straddling.filter(entry => tracks.has(entry.instance.trackId) && entry.instance.linkedId).map(entry => entry.instance.linkedId));
    for (const entry of straddling) if (tracks.has(entry.instance.trackId) || (!!entry.instance.linkedId && groups.has(entry.instance.linkedId))) {
      unlocked(sequence, entry.instance.trackId);
      cut(entry.instance.id, at, nextId());
    }
    instances = rippleFrom(sequence, instances, placed.map(row => ({ trackId: row.trackId, from: at })), durationOf(sequence, placed[0]), new Set());
    return [...instances, ...placed];
  }
  for (const row of placed) {
    const end = at + durationOf(sequence, row);
    /* A dissolve into what is replaced becomes a cut: its outgoing partner is now the new instance or nothing. */
    instances = instances.map(other => other.trackId === row.trackId && other.startFrame >= at && other.startFrame <= end && (other.overlapFrames ?? 0) > 0 ? { ...other, overlapFrames: 0 } : other);
    const covered = (planOf().tracks.find(group => group.track.id === row.trackId)?.entries ?? []).filter(entry => entry.startFrame < end && entry.endFrame > at);
    for (const entry of covered) {
      const id = entry.instance.id, before = entry.startFrame < at, after = entry.endFrame > end;
      if (!before && !after) { instances = instances.filter(other => other.id !== id); continue; }
      if (before && after) { cut(id, end, nextId()); const middle = cut(id, at, `${id}:replaced`); instances = instances.filter(other => other.id !== middle); continue; }
      if (before) { const tail = cut(id, at, `${id}:replaced`); instances = instances.filter(other => other.id !== tail); continue; }
      const kept = cut(id, end, `${id}:kept`);
      instances = instances.filter(other => other.id !== id).map(other => other.id === kept ? { ...other, id } : other);
    }
  }
  return [...instances, ...placed];
}

function rearrange(sequence: EditSequence, plan: EditSequencePlan, instances: readonly EditInstance[], target: EditInstance, command: Extract<EditTrimCommand, { kind: "rearrange" }>): EditInstance[] {
  if (command.beforeId === target.id) fail("invalid-command", "Choose another instance to move this one before.", target.id);
  const targets = editTargets(sequence, target, command.linked), moving = new Set(targets.map(row => row.id));
  const head = entryIn(plan, target.id), length = head.endFrame - head.startFrame;
  /* Lift: what met each moving instance's end loses its dissolve, and each track closes up. */
  const joined = new Set(targets.flatMap(row => { const next = meetingNext(plan, entryIn(plan, row.id)); return next ? [next.instance.id] : []; }));
  let rows = instances.map(row => joined.has(row.id) && (row.overlapFrames ?? 0) > 0 ? { ...row, overlapFrames: 0 } : row);
  rows = rippleFrom(sequence, rows, targets.map(row => ({ trackId: row.trackId, from: entryIn(plan, row.id).endFrame })), -length, moving);
  const rest = rows.filter(row => !moving.has(row.id));
  let to: number;
  if (command.beforeId === null) to = rest.filter(row => row.trackId === target.trackId).reduce((end, row) => Math.max(end, row.startFrame + durationOf(sequence, row)), 0);
  else {
    const before = rest.find(row => row.id === command.beforeId);
    if (!before || before.trackId !== target.trackId) fail("invalid-command", "Choose an instance on the same track to move this one before.", target.id);
    to = before.startFrame;
  }
  /* Drop: room opens at the destination on each moving instance's track, and what now follows it starts with a cut. */
  rows = rippleFrom(sequence, rows, targets.map(row => ({ trackId: row.trackId, from: to + row.startFrame - target.startFrame })), length, moving);
  return rows.map(row => {
    if (moving.has(row.id)) return { ...row, startFrame: to + row.startFrame - target.startFrame, overlapFrames: 0 };
    return row.trackId === target.trackId && row.startFrame === to + length && (row.overlapFrames ?? 0) > 0 ? { ...row, overlapFrames: 0 } : row;
  });
}

/** One pure mutation, fully validated before it can enter a store transaction. No IDs are generated here. */
export function applyEditSequenceCommand(value: EditSequence, input: EditSequenceCommand): EditSequence {
  const sequence = parseStructure(value);
  if (!sequence) fail("invalid-sequence", "The edit sequence has an invalid or unknown field.");
  const plan = buildPlan(sequence), command = parseEditSequenceCommand(input);
  if (!command) fail("invalid-command", "The edit command has an invalid or unknown field.");
  let sources = [...sequence.sources], tracks = [...sequence.tracks], instances = [...sequence.instances], name = sequence.name;
  let titles = sequence.titles ? [...sequence.titles] : undefined;
  const target = "instanceId" in command ? instances.find(row => row.id === command.instanceId) : undefined;
  if ("instanceId" in command && !target) fail("missing-instance", "The selected edit instance no longer exists.", command.instanceId);
  if (target) unlocked(sequence, target.trackId);
  switch (command.kind) {
    case "insert": {
      unlocked(sequence, command.instance.trackId);
      if (instances.some(row => row.id === command.instance.id)) fail("duplicate-id", "Choose a new instance identity.", command.instance.id);
      if (command.source) {
        if (sources.some(row => row.id === command.source!.id)) fail("source-immutable", "Imported source identities cannot be replaced. Import a new source identity.");
        if (command.instance.sourceId !== command.source.id) fail("missing-source", "The inserted instance must reference its supplied source.", command.instance.id);
        sources.push(command.source);
      }
      instances.push(command.instance); break;
    }
    case "update": instances = instances.map(row => row.id === target!.id ? { ...row, ...command.patch,
      ...(command.patch.fadeInFrames !== undefined ? { fadeInOffsetFrames: 0 } : {}),
      ...(command.patch.fadeOutFrames !== undefined ? { fadeOutOffsetFrames: 0 } : {}),
    } : row); break;
    case "move":
      unlocked(sequence, command.trackId ?? target!.trackId);
      instances = instances.map(row => row.id === target!.id ? { ...row, startFrame: command.startFrame, trackId: command.trackId ?? row.trackId } : row); break;
    case "set-overlap": instances = instances.map(row => row.id === target!.id ? { ...row, overlapFrames: command.frames } : row); break;
    case "delete": {
      const entry = plan.tracks.flatMap(row => row.entries).find(row => row.instance.id === target!.id)!;
      const group = plan.tracks.find(row => row.track.id === target!.trackId)!.entries;
      const successor = group[group.indexOf(entry) + 1];
      instances = instances.filter(row => row.id !== target!.id).map(row => ({ ...row,
        ...(row.id === successor?.instance.id && successor.startFrame === entry.endFrame ? { overlapFrames: 0 } : {}),
        ...(command.ripple && row.trackId === target!.trackId && row.startFrame >= entry.endFrame ? { startFrame: row.startFrame - (entry.endFrame - entry.startFrame) } : {}),
      })); break;
    }
    case "split": {
      if (instances.some(row => row.id === command.newId)) fail("duplicate-id", "The split needs a new instance identity.", command.newId);
      const [left, right] = splitPieces(sequence, entryIn(plan, target!.id), command.atFrame, command.newId);
      instances = instances.flatMap(row => row.id === target!.id ? [left, right] : [row]); break;
    }
    case "ripple-trim": instances = rippleTrim(sequence, plan, instances, target!, command); break;
    case "roll": instances = roll(sequence, plan, instances, target!, command); break;
    case "slip": instances = slip(sequence, plan, instances, target!, command); break;
    case "slide": instances = slide(sequence, plan, instances, target!, command); break;
    case "swap-source": instances = swapSource(sequence, plan, instances, target!, command); break;
    case "retime": instances = retime(sequence, plan, instances, target!, command); break;
    case "place": instances = place(sequence, instances, command); break;
    case "rearrange": instances = rearrange(sequence, plan, instances, target!, command); break;
    case "track-settings": {
      const track = tracks.find(row => row.id === command.trackId);
      if (!track) fail("missing-track", "Choose an existing track.");
      if (track.locked && !(Object.keys(command.patch).length === 1 && command.patch.locked === false)) fail("locked-track", "Unlock this track before changing its settings.");
      tracks = tracks.map(row => {
        if (row.id !== track.id) return row;
        const { duck: change, ...patch } = command.patch, { duck: _old, ...kept } = { ...row, ...patch };
        const ducking = change === undefined ? row.duck : change ?? undefined;
        return ducking ? { ...kept, duck: ducking } : kept;
      }); break;
    }
    case "rename": name = command.name; break;
    case "add-track":
      if (tracks.some(row => row.id === command.track.id)) fail("duplicate-id", "Choose a new track identity.");
      tracks.push(command.track); break;
    case "title": {
      unlocked(sequence, command.title.trackId);
      const old = titles?.find(row => row.id === command.title.id);
      if (old) unlocked(sequence, old.trackId);
      titles = old ? titles!.map(row => row.id === old.id ? command.title : row) : [...titles ?? [], command.title]; break;
    }
    case "title-delete": {
      const old = titles?.find(row => row.id === command.titleId);
      if (!old) fail("missing-instance", "That title is no longer in the sequence.");
      unlocked(sequence, old.trackId);
      titles = titles!.filter(row => row.id !== old.id); break;
    }
  }
  titles = settleTitles(titles, instances);
  const result = parseStructure({ ...sequence, name, sources, tracks, instances, ...(titles ? { titles } : {}) });
  if (!result) fail("invalid-sequence", "The command produced an invalid edit sequence.");
  buildPlan(result);
  return result;
}
function fade(entry: EditPlanEntry, frameValue: number): number {
  const local = frameValue - entry.startFrame, duration = entry.endFrame - entry.startFrame;
  // Pre-roll is governed by its join weight, not by a second ordinary body fade.
  if (local < 0) return 1;
  return Math.min(entry.instance.fadeInFrames ? Math.min(1, (local + (entry.instance.fadeInOffsetFrames ?? 0)) / entry.instance.fadeInFrames) : 1,
    entry.instance.fadeOutFrames ? Math.min(1, (duration - local + (entry.instance.fadeOutOffsetFrames ?? 0)) / entry.instance.fadeOutFrames) : 1);
}
/** The tracks that play: not muted, and the soloed ones of a kind when any of that kind is soloed. Shared by preview and export. */
export function editActiveTrackIds(tracks: readonly EditTrack[]): ReadonlySet<string> {
  const solo = new Set(tracks.filter(track => track.solo && !track.muted).map(track => track.kind));
  return new Set(tracks.filter(track => !track.muted && (!solo.has(track.kind) || track.solo)).map(track => track.id));
}
/**
 * WHERE A TRACK DUCKS (P6): the spans its key tracks play clips (pre-roll included), merged where they touch or their
 * ramps would meet, in output frames, end exclusive. A muted or soloed-out key track ducks nothing, as it plays nothing.
 *
 * A SILENT CLIP DUCKS NOTHING EITHER (owner decision A, 2026-11-23). A clip at gain 0 (a clip's generated sound a new
 * cut starts muted, or any clip muted by its own gain) or on a key track at gain 0 plays nothing, so the music is not
 * dipped under silence. The preview's sampler, the master's filter (`editDuckExpression`) and the interchange's volume
 * keyframes all read these spans, so they agree.
 */
export function editDuckSpans(plan: EditSequencePlan, track: EditTrack): readonly { readonly startFrame: number; readonly endFrame: number }[] {
  if (!track.duck) return [];
  const active = editActiveTrackIds(plan.tracks.map(row => row.track)), ramp = track.duck.rampFrames;
  const spans = plan.tracks.filter(row => track.duck!.by.includes(row.track.id) && active.has(row.track.id) && row.track.gain > 0)
    .flatMap(row => row.entries.filter(entry => entry.instance.gain > 0).map(entry => ({ startFrame: entry.prerollStartFrame, endFrame: entry.endFrame })))
    .sort((a, b) => a.startFrame - b.startFrame);
  const merged: { startFrame: number; endFrame: number }[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.startFrame - ramp <= last.endFrame + ramp) last.endFrame = Math.max(last.endFrame, span.endFrame);
    else merged.push({ ...span });
  }
  return merged;
}
/** How much of the duck applies at a (continuous) output frame: 0 is none, 1 is all of it. */
export function editDuckDepth(spans: readonly { readonly startFrame: number; readonly endFrame: number }[], rampFrames: number, at: number): number {
  let depth = 0;
  for (const span of spans) {
    const value = rampFrames > 0 ? Math.min((at - (span.startFrame - rampFrames)) / rampFrames, (span.endFrame + rampFrames - at) / rampFrames)
      : at >= span.startFrame && at < span.endFrame ? 1 : 0;
    depth = Math.max(depth, Math.max(0, Math.min(1, value)));
  }
  return depth;
}
/**
 * THE INSTANCES THE MONITOR LOADS IN FULL around a playhead (2026-11-22): each one from `aheadFrames` before its pre-roll
 * to its end. A clip's sound is its full take (a 6 s 1080p CRF-12 MP4 is ~25 MB), and every instance preloading at once
 * pulled ~1 GB through the owner's tunnel on each visit to a 32-shot cut; the rest read only their metadata.
 */
export function editInstancesNear(plan: EditSequencePlan, frame: number, aheadFrames: number): ReadonlySet<string> {
  const near = new Set<string>();
  for (const { entries } of plan.tracks) for (const entry of entries) {
    if (frame >= entry.prerollStartFrame - aheadFrames && frame < entry.endFrame) near.add(entry.instance.id);
  }
  return near;
}
/** Gaps are black/silent. Video uses integer frames; audio keeps continuous output time. */
export function sampleEditSequence(plan: EditSequencePlan, outputFrame: number): EditSequenceSample {
  const video: { trackId: string; order: number; layers: readonly EditLayerSample[] }[] = [], audio: EditLayerSample[] = [];
  if (!Number.isFinite(outputFrame) || outputFrame < 0 || outputFrame >= plan.durationFrames) return Object.freeze({ frame: outputFrame, video: Object.freeze(video), audio: Object.freeze(audio) });
  const soloKinds = new Set(plan.tracks.filter(row => row.track.solo && !row.track.muted).map(row => row.track.kind));
  for (const { track, entries } of plan.tracks) {
    if (track.muted || (soloKinds.has(track.kind) && !track.solo) || !entries.length) continue;
    const ducked = track.duck ? 1 - (1 - track.duck.gain) * editDuckDepth(editDuckSpans(plan, track), track.duck.rampFrames, outputFrame) : 1;
    const clock = track.kind === "video" ? Math.floor(outputFrame) : outputFrame;
    // The legacy single-track sampler parks the final picture. Independent tracks must end instead.
    if (clock < entries[0].startFrame || clock >= entries[entries.length - 1].endFrame) continue;
    const legacy: TimelineEditPlanEntry[] = entries.map(entry => ({ shotId: entry.instance.id, startFrame: entry.startFrame,
      endFrame: entry.endFrame, seconds: (entry.endFrame - entry.startFrame) / plan.fps, start: entry.startFrame / plan.fps, edit: entry.edit }));
    const layers = timelineEditMix(legacy, clock, track.kind).map(mixed => {
      const entry = entries.find(row => row.instance.id === mixed.entry.shotId)!, envelope = fade(entry, clock);
      return Object.freeze({ instanceId: entry.instance.id, trackId: track.id, sourceId: entry.source.id, ref: entry.source.ref,
        sourceFrame: mixed.sample.sourceFrame,
        // A retimed picture samples on its slowed clock; its media time is still the source's own.
        sourceSeconds: entry.instance.retimeRepeat ? mixed.sample.sourceFrame * entry.source.fpsDenominator / entry.source.fpsNumerator : mixed.sample.sourceSeconds,
        holding: mixed.sample.holding, weight: mixed.weight,
        gain: entry.instance.gain * track.gain * envelope * mixed.weight * ducked,
        opacity: entry.instance.opacity * envelope,
        transform: entry.instance.transform ?? Object.freeze({ x: 0, y: 0, width: plan.width, height: plan.height }) });
    });
    if (track.kind === "video" && layers.length) video.push(Object.freeze({ trackId: track.id, order: track.order, layers: Object.freeze(layers) }));
    else if (track.kind === "audio") audio.push(...layers);
  }
  return Object.freeze({ frame: outputFrame, video: Object.freeze(video), audio: Object.freeze(audio) });
}

/** A picture's own pixel size: a take's, or the proxy the picture is read from. Zero when it is not known. */
export interface EditPictureSize { readonly width: number; readonly height: number }
/** A rectangle in pixels. A fit's are fractional; the browser canvas draws them sub-pixel. */
export interface EditPictureRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface EditPictureFit {
  /** True when the picture fills its box, cropping at most the aspect residual; false when it is contained inside it. */
  readonly cover: boolean;
  /** The part of the picture that is shown, in the picture's own pixels. */
  readonly source: EditPictureRect;
  /** Where that part is drawn, in canvas pixels. */
  readonly target: EditPictureRect;
}
/**
 * Within this share of the box's aspect a picture is the SAME SHAPE as its box: the older stitch exporter's rule
 * (`fitFilter`, lib/comfy/ffmpeg.ts), its threshold and its strict comparison. LTX renders 1920x1088, because 1080 is not
 * on the 32-pixel grid, and that is 0.74% from 16:9; the nearest real difference, 16:9 against 4:3, is 33%.
 */
export const EDIT_COVER_ASPECT_TOLERANCE = 0.02;
/**
 * HOW A PICTURE FILLS ITS BOX: the one owner, read by the Program canvas (`edit-sequence-preview.tsx`) and the master's
 * graph (`editPictureFitFilter`, edit-sequence-render.ts), so the two cannot disagree about it.
 *
 * EVERY FILM MASTER FROM THE CUT WAS PILLARBOXED (2026-11-23). Both contained each 1920x1088 take in the 1920x1080 frame:
 * the picture was shrunk to about 1906 wide and 7 black columns stood on each side, in all six masters exported from a
 * cut (takes 2, 3, 5, 6 and 7 of Four Seasons and Road, read at 20, 60 and 100 s), and the preview drew the same bars,
 * so preview and master agreed with each other and nothing that compares the two could see it. The older exporter met
 * this defect and fixed it with this rule.
 *
 * So a picture whose aspect is within `EDIT_COVER_ASPECT_TOLERANCE` of its box's COVERS the box: scaled until it fills it,
 * centred, and the residual cropped (4 rows off the top and bottom of a 1088-row take, 0.7%). Any other shape (a portrait
 * take in a 16:9 cut, a picture-in-picture box of another shape) is CONTAINED, centred, as before, with transparent
 * padding that shows the track beneath. A size that is not known is contained: a bar is visible and recoverable, and a
 * guess that crops could cut a portrait to ribbons.
 */
export function editPictureFit(picture: EditPictureSize, box: EditTransform): EditPictureFit {
  const known = picture.width > 0 && picture.height > 0, boxAspect = box.width / box.height;
  const cover = known && Math.abs(picture.width / picture.height - boxAspect) / boxAspect < EDIT_COVER_ASPECT_TOLERANCE;
  if (cover) {
    const scale = Math.max(box.width / picture.width, box.height / picture.height), width = box.width / scale, height = box.height / scale;
    return Object.freeze({ cover, source: Object.freeze({ x: (picture.width - width) / 2, y: (picture.height - height) / 2, width, height }),
      target: Object.freeze({ x: box.x, y: box.y, width: box.width, height: box.height }) });
  }
  const scale = known ? Math.min(box.width / picture.width, box.height / picture.height) : 0, width = picture.width * scale, height = picture.height * scale;
  return Object.freeze({ cover, source: Object.freeze({ x: 0, y: 0, width: picture.width, height: picture.height }),
    target: Object.freeze({ x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height }) });
}
