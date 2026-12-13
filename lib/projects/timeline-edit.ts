import type { ComfyRef } from "./types";
import { badRef } from "./validate";

/** Editorial authority belongs to exact selected-take bytes, never generation timing. */
export interface TimelineEditSource {
  readonly ref: ComfyRef;
  readonly clipRunId: string | null;
  readonly sha256: string;
  readonly byteLength: number;
  readonly frameCount: number;
  readonly fpsNumerator: number;
  readonly fpsDenominator: number;
}
export interface TimelineEdit {
  readonly version: 1;
  readonly source: TimelineEditSource;
  readonly inFrame: number;
  readonly outFrame: number;
  readonly holdFrames: number;
  readonly outputFps: number;
  /** Incoming pre-roll fades end at this Shot's existing cut. Absent means a hard join. */
  readonly videoOverlapFrames?: number;
  readonly audioOverlapFrames?: number;
}
export interface TimelineEditMode { readonly version: 1; readonly fps: number }
export interface TimelineEditPlanEntry {
  readonly shotId: string;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly seconds: number;
  readonly start: number;
  readonly edit: TimelineEdit;
}
export type TimelineEditPlanCode = "invalid-mode" | "missing-clip" | "missing-edit" | "invalid-edit" | "stale-edit" | "fps-mismatch" | "duplicate-shot" | "unsafe-duration" | "missing-handles";
export class TimelineEditPlanError extends Error {
  readonly code: TimelineEditPlanCode;
  readonly shotId: string | null;
  constructor(code: TimelineEditPlanCode, message: string, shotId: string | null = null) {
    super(message);
    this.name = "TimelineEditPlanError";
    this.code = code;
    this.shotId = shotId;
  }
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}
function validFps(value: unknown): value is number {
  return positiveInteger(value) && value <= 60;
}
function parseRef(value: unknown): ComfyRef | null {
  const ref = record(value);
  if (!ref || !exact(ref, ["filename", "subfolder", "type"])
    || typeof ref.filename !== "string" || !ref.filename.trim() || /[\\/\x00-\x1f\x7f]/.test(ref.filename)
    || typeof ref.subfolder !== "string" || /[\\\x00-\x1f\x7f]/.test(ref.subfolder)
    || (ref.subfolder !== "" && ref.subfolder.split("/").some(segment => !segment || segment === "."))
    || (ref.type !== "input" && ref.type !== "output") || badRef(ref)) return null;
  return Object.freeze({ filename: ref.filename, subfolder: ref.subfolder, type: ref.type });
}
export function parseTimelineEditSource(value: unknown): TimelineEditSource | null {
  const source = record(value), ref = parseRef(source?.ref);
  if (!source || !exact(source, ["ref", "clipRunId", "sha256", "byteLength", "frameCount", "fpsNumerator", "fpsDenominator"])
    || !ref || (source.clipRunId !== null && (typeof source.clipRunId !== "string" || !source.clipRunId.trim() || source.clipRunId !== source.clipRunId.trim()))
    || typeof source.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(source.sha256)
    || !positiveInteger(source.byteLength) || !positiveInteger(source.frameCount)
    || !positiveInteger(source.fpsNumerator) || !positiveInteger(source.fpsDenominator)) return null;
  return Object.freeze({ ref, clipRunId: source.clipRunId as string | null, sha256: source.sha256,
    byteLength: source.byteLength, frameCount: source.frameCount, fpsNumerator: source.fpsNumerator, fpsDenominator: source.fpsDenominator });
}
/** Ceil once onto the output grid. No hidden speed fitting or fractional frame. */
export function timelineEditRetainedFrames(edit: TimelineEdit): number {
  const numerator = BigInt(edit.outFrame - edit.inFrame) * BigInt(edit.source.fpsDenominator) * BigInt(edit.outputFps);
  const denominator = BigInt(edit.source.fpsNumerator);
  return Number((numerator + denominator - BigInt(1)) / denominator);
}
export function timelineEditDurationFrames(edit: TimelineEdit): number {
  return timelineEditRetainedFrames(edit) + edit.holdFrames;
}
export function parseTimelineEdit(value: unknown): TimelineEdit | null {
  const edit = record(value), source = parseTimelineEditSource(edit?.source);
  const optional = ["videoOverlapFrames", "audioOverlapFrames"].filter(key => edit && Object.hasOwn(edit, key));
  if (!edit || !exact(edit, ["version", "source", "inFrame", "outFrame", "holdFrames", "outputFps", ...optional])
    || edit.version !== 1 || !source || !Number.isSafeInteger(edit.inFrame) || (edit.inFrame as number) < 0
    || !positiveInteger(edit.outFrame) || edit.outFrame <= (edit.inFrame as number) || edit.outFrame > source.frameCount
    || !Number.isSafeInteger(edit.holdFrames) || (edit.holdFrames as number) < 0 || !validFps(edit.outputFps)
    || optional.some(key => !Number.isSafeInteger(edit[key]) || (edit[key] as number) < 0)) return null;
  const parsed: TimelineEdit = { version: 1, source, inFrame: edit.inFrame as number, outFrame: edit.outFrame,
    holdFrames: edit.holdFrames as number, outputFps: edit.outputFps,
    ...(Object.hasOwn(edit, "videoOverlapFrames") ? { videoOverlapFrames: edit.videoOverlapFrames as number } : {}),
    ...(Object.hasOwn(edit, "audioOverlapFrames") ? { audioOverlapFrames: edit.audioOverlapFrames as number } : {}) };
  if (!positiveInteger(timelineEditDurationFrames(parsed))) return null;
  return Object.freeze(parsed);
}
export function timelineEditHandleFrames(edit: TimelineEdit): number {
  return Math.max(edit.videoOverlapFrames ?? 0, edit.audioOverlapFrames ?? 0);
}
export function timelineEditSourceHandleFrames(edit: TimelineEdit): number {
  const numerator = BigInt(timelineEditHandleFrames(edit)) * BigInt(edit.source.fpsNumerator);
  const denominator = BigInt(edit.outputFps) * BigInt(edit.source.fpsDenominator);
  return Number((numerator + denominator - BigInt(1)) / denominator);
}
/** No clamping or invented frames: excluded source head frames are the handle. */
export function timelineEditHandleError(edit: TimelineEdit, previousFrames?: number): string | null {
  const handle = timelineEditHandleFrames(edit), sourceFrames = timelineEditSourceHandleFrames(edit);
  if (sourceFrames > edit.inFrame) return `This overlap needs ${sourceFrames} source pre-roll frames before In; only ${edit.inFrame} are available. Reduce the overlap or move In later.`;
  if (previousFrames !== undefined && handle > previousFrames) return `This overlap needs ${handle} outgoing frames; the previous Shot has only ${previousFrames}. Reduce the overlap.`;
  return null;
}
export function parseTimelineEditMode(value: unknown): TimelineEditMode | null {
  const mode = record(value);
  return mode && exact(mode, ["version", "fps"]) && mode.version === 1 && validFps(mode.fps)
    ? Object.freeze({ version: 1, fps: mode.fps }) : null;
}
export function timelineEditMatchesTake(edit: TimelineEdit, clip: ComfyRef | null, runId: string | null | undefined): boolean {
  const source = edit.source;
  return clip !== null && source.ref.filename === clip.filename && source.ref.subfolder === clip.subfolder
    && source.ref.type === clip.type && source.clipRunId === (runId ?? null);
}
export function createWholeTakeTimelineEdit(source: TimelineEditSource, outputFps: number): TimelineEdit {
  const edit = parseTimelineEdit({ version: 1, source, inFrame: 0, outFrame: source.frameCount, holdFrames: 0, outputFps });
  if (!edit) throw new Error("The take needs verified constant-frame-rate metadata and a valid output rate.");
  return edit;
}
/** Caller supplies play order. Legacy fixed-slot timing is deliberately not read. */
export function planEditedTimeline(
  shots: readonly { id: string; clip: ComfyRef | null; clipRunId?: string | null; clipEdit?: TimelineEdit | null }[],
  mode: TimelineEditMode,
): TimelineEditPlanEntry[] {
  const parsedMode = parseTimelineEditMode(mode);
  if (!parsedMode) throw new TimelineEditPlanError("invalid-mode", "Choose a valid edited timeline frame rate.");
  let cursor = 0;
  const seen = new Set<string>();
  return shots.map((shot, index) => {
    if (seen.has(shot.id)) throw new TimelineEditPlanError("duplicate-shot", "The edited timeline repeats a Shot identity.", shot.id);
    seen.add(shot.id);
    if (!shot.clip) throw new TimelineEditPlanError("missing-clip", "A Shot has no selected take. Complete or remove it before planning the edited cut.", shot.id);
    if (!shot.clipEdit) throw new TimelineEditPlanError("missing-edit", "A selected take needs verified timeline metadata.", shot.id);
    const edit = parseTimelineEdit(shot.clipEdit);
    if (!edit) throw new TimelineEditPlanError("invalid-edit", "The selected take's timeline edit is invalid.", shot.id);
    if (!timelineEditMatchesTake(edit, shot.clip, shot.clipRunId)) throw new TimelineEditPlanError("stale-edit", "The timeline edit belongs to a different take. Verify the selected take again.", shot.id);
    if (edit.outputFps !== parsedMode.fps) throw new TimelineEditPlanError("fps-mismatch", "The take edit and timeline use different output frame rates.", shot.id);
    const handleError = index === 0 && timelineEditHandleFrames(edit) > 0 ? "The first Shot has no previous Shot to overlap. Set its video and audio overlaps to zero."
      : timelineEditHandleError(edit, index > 0 ? timelineEditDurationFrames(shots[index - 1].clipEdit!) : 0);
    if (handleError) throw new TimelineEditPlanError("missing-handles", handleError, shot.id);
    const frames = timelineEditDurationFrames(edit), endFrame = cursor + frames;
    if (!Number.isSafeInteger(endFrame)) throw new TimelineEditPlanError("unsafe-duration", "The edited cut is too long to represent safely.", shot.id);
    const entry = { shotId: shot.id, startFrame: cursor, endFrame, seconds: frames / parsedMode.fps, start: cursor / parsedMode.fps, edit };
    cursor = endFrame;
    return Object.freeze(entry);
  });
}
export function timelineEditSample(edit: TimelineEdit, outputFrame: number): { sourceFrame: number; sourceSeconds: number; holding: boolean } {
  if (!Number.isSafeInteger(outputFrame)) throw new Error("Timeline sampling requires an integer output frame.");
  const retainedFrames = timelineEditRetainedFrames(edit);
  const frame = Math.max(0, Math.min(timelineEditDurationFrames(edit) - 1, outputFrame));
  const holding = frame >= retainedFrames;
  const offset = Number(BigInt(frame) * BigInt(edit.source.fpsNumerator) / (BigInt(edit.outputFps) * BigInt(edit.source.fpsDenominator)));
  const sourceFrame = holding ? edit.outFrame - 1 : Math.min(edit.outFrame - 1, edit.inFrame + offset);
  return { sourceFrame, sourceSeconds: sourceFrame * edit.source.fpsDenominator / edit.source.fpsNumerator, holding };
}
/** Incoming handles are sampled before In; full-weight incoming In still lands on its cut. */
export function timelineEditPrerollSample(edit: TimelineEdit, outputFrame: number): ReturnType<typeof timelineEditSample> {
  if (outputFrame >= 0) return timelineEditSample(edit, outputFrame);
  if (!Number.isSafeInteger(outputFrame)) throw new Error("Timeline sampling requires an integer output frame.");
  const handle = timelineEditHandleFrames(edit), offset = handle + outputFrame;
  if (offset < 0) throw new Error("The requested frame precedes the selected overlap handle.");
  const numerator = BigInt(offset) * BigInt(edit.source.fpsNumerator);
  const denominator = BigInt(edit.outputFps) * BigInt(edit.source.fpsDenominator);
  const sourceFrame = Math.min(edit.inFrame - 1, edit.inFrame - timelineEditSourceHandleFrames(edit) + Number(numerator / denominator));
  if (sourceFrame < 0) throw new Error("The selected source has no requested pre-roll frame.");
  return { sourceFrame, sourceSeconds: sourceFrame * edit.source.fpsDenominator / edit.source.fpsNumerator, holding: false };
}
export interface TimelineEditMixSample {
  readonly entry: TimelineEditPlanEntry;
  readonly sample: ReturnType<typeof timelineEditSample>;
  readonly weight: number;
}
/** Shared preview/export clock: a linear incoming fade ends on the immutable cut frame. */
export function timelineEditMix(plan: readonly TimelineEditPlanEntry[], outputFrame: number, kind: "video" | "audio"): readonly TimelineEditMixSample[] {
  if (!plan.length || !Number.isFinite(outputFrame) || (kind === "video" && !Number.isSafeInteger(outputFrame))) return [];
  const frame = Math.max(0, Math.min(plan.at(-1)!.endFrame - (kind === "video" ? 1 : 1e-8), outputFrame));
  const index = plan.findIndex(entry => frame >= entry.startFrame && frame < entry.endFrame), entry = plan[index];
  if (!entry) return [];
  const next = plan[index + 1], overlap = next ? (kind === "video" ? next.edit.videoOverlapFrames : next.edit.audioOverlapFrames) ?? 0 : 0;
  const sample = (target: TimelineEditPlanEntry) => {
    const local = frame - target.startFrame;
    const value = timelineEditPrerollSample(target.edit, Math.floor(local));
    if (kind !== "audio") return value;
    const nativeFrameSeconds = target.edit.source.fpsDenominator / target.edit.source.fpsNumerator;
    return { ...value,
      holding: local / target.edit.outputFps >= (target.edit.outFrame - target.edit.inFrame) * nativeFrameSeconds,
      sourceSeconds: Math.min(target.edit.outFrame * nativeFrameSeconds,
        target.edit.inFrame * nativeFrameSeconds + local / target.edit.outputFps) };
  };
  const primary = { entry, sample: sample(entry), weight: 1 };
  if (!next || overlap === 0 || frame < next.startFrame - overlap) return [primary];
  const weight = (frame - (next.startFrame - overlap)) / overlap;
  return [{ ...primary, weight: 1 - weight }, { entry: next, sample: sample(next), weight }];
}
