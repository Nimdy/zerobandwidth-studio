import { FilmContractError } from "./film-types";
import { parseFilmClockSource } from "./film-sources";

export const FILM_MAX_SHOT_SLOTS = 64;
export interface FilmFrameConversion {
  /** Original lexical decimal, preserved (including trailing zeroes). */
  readonly decimalSeconds: string;
  readonly fps: number;
  readonly durationFrames: number;
  readonly rounding: "nearest-frame-ties-up";
  /** Exact signed difference: rounded frames minus decimalSeconds × fps, as a rational. */
  readonly roundingDeltaFrames: { readonly numerator: string; readonly denominator: string };
}
function integer(value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new FilmContractError(`${label} is out of range.`);
  return value;
}
function checkedFps(value: number): number { return parseFilmClockSource({ version: 1, fps: value }).fps; }
const ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), TEN = BigInt(10), MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
function safe(value: bigint, label: string): number {
  if (value < ZERO || value > MAX_SAFE) throw new FilmContractError(`${label} exceeds safe integer frames.`);
  return Number(value);
}
/** Only exact, bounded positive decimal seconds. Missing/range/exponent/zero inputs never become defaults. */
export function filmSecondsToFrames(decimalSeconds: string, fps: number): FilmFrameConversion {
  checkedFps(fps);
  if (typeof decimalSeconds !== "string" || decimalSeconds.length > 64 || !/^[0-9]+(?:\.[0-9]+)?$/.test(decimalSeconds)) {
    throw new FilmContractError("duration must be an exact decimal string of at most 64 characters; ranges, whitespace and exponents need explicit interpretation.");
  }
  const [whole, fraction = ""] = decimalSeconds.split(".");
  const denominator = TEN ** BigInt(fraction.length);
  const secondsNumerator = BigInt(whole + fraction);
  if (secondsNumerator === ZERO) throw new FilmContractError("zero duration remains unresolved; it cannot become one frame.");
  const scaled = secondsNumerator * BigInt(fps);
  const frames = (TWO * scaled + denominator) / (TWO * denominator);
  if (frames < ONE) throw new FilmContractError("duration rounds to zero frames; an explicit longer duration is required.");
  const durationFrames = safe(frames, "duration");
  return Object.freeze({ decimalSeconds, fps, durationFrames, rounding: "nearest-frame-ties-up",
    roundingDeltaFrames: Object.freeze({ numerator: (frames * denominator - scaled).toString(), denominator: denominator.toString() }) });
}
export interface FilmPartitionInput {
  readonly durationFrames: number;
  readonly shotCount: number;
  /** Chosen by the take/scene owner, not guessed by this arithmetic helper. */
  readonly minFrames: number;
  readonly maxFrames: number;
}
export type FilmFramePartition = { readonly ok: true; readonly frames: readonly number[] }
  | { readonly ok: false; readonly reason: string };
function partitionBounds(input: FilmPartitionInput): void {
  integer(input.durationFrames, "scene durationFrames", 1);
  integer(input.shotCount, "shotCount", 1, FILM_MAX_SHOT_SLOTS);
  integer(input.minFrames, "minimum hold", 1); integer(input.maxFrames, "maximum hold", input.minFrames);
}
/** Balanced proposal only: equal quotient, with one remainder frame to each earliest slot. Never rewrites an artist partition. */
export function partitionFilmFrames(input: FilmPartitionInput): FilmFramePartition {
  partitionBounds(input);
  const total = BigInt(input.durationFrames), count = BigInt(input.shotCount);
  if (total < count * BigInt(input.minFrames) || total > count * BigInt(input.maxFrames)) {
    return Object.freeze({ ok: false, reason: `${input.durationFrames} frames cannot fill ${input.shotCount} shots within ${input.minFrames}–${input.maxFrames} frames each.` });
  }
  const quotient = total / count, remainder = Number(total % count);
  return Object.freeze({ ok: true, frames: Object.freeze(Array.from({ length: input.shotCount }, (_, index) => safe(quotient + (index < remainder ? ONE : ZERO), "shot hold"))) });
}
/** Validate a proposed/artist partition without balancing it: order and every supplied hold are preserved. */
export function validateFilmFramePartition(input: FilmPartitionInput, frames: readonly number[]): readonly number[] {
  partitionBounds(input);
  if (!Array.isArray(frames) || frames.length !== input.shotCount) throw new FilmContractError("frame partition has the wrong shot count.");
  let total = ZERO;
  const checked = Array.from(frames).map((value) => {
    const frame = integer(value, "shot hold", input.minFrames, input.maxFrames); total += BigInt(frame); return frame;
  });
  if (total !== BigInt(input.durationFrames)) throw new FilmContractError("shot frame holds do not sum exactly to their scene duration.");
  return Object.freeze(checked);
}
export interface FilmFrameSpan {
  readonly startFrame: number;
  readonly durationFrames: number;
  readonly endFrame: number;
  /** Derived compatibility value, not a decoded output duration. */
  readonly seconds: number;
}
/** Prefix sums in frames; no accumulated floating-point seconds. */
export function filmFrameBoundaries(frames: readonly number[], fps: number, startFrame = 0): readonly FilmFrameSpan[] {
  checkedFps(fps); integer(startFrame, "startFrame");
  if (!Array.isArray(frames) || frames.length > FILM_MAX_SHOT_SLOTS) throw new FilmContractError("frame sequence is not a bounded shot list.");
  let cursor = BigInt(startFrame);
  return Object.freeze(Array.from(frames).map((value) => {
    const durationFrames = integer(value, "durationFrames", 1);
    const start = safe(cursor, "startFrame"); cursor += BigInt(durationFrames);
    return Object.freeze({ startFrame: start, durationFrames, endFrame: safe(cursor, "endFrame"), seconds: durationFrames / fps });
  }));
}
