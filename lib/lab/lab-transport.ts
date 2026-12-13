/**
 * ONE CLOCK, SEVERAL PLAYERS: how the Lab keeps a source under its result, or
 * two to four takes side by side, on the same moment.
 *
 * The first player is the clock; every other player follows it.
 *
 *  - While the clock plays, a follower more than half a frame off has its rate
 *    nudged until it is back (a small drift never shows as a jump), and one
 *    more than LAB_FOLLOW_JUMP_SECONDS off (a loop, a seek, a stall) is put on
 *    the clock's time at once.
 *  - While the clock is paused, OR STALLED (buffering or seeking while not
 *    paused, which is not playing), a follower is paused ON the clock's time,
 *    so a paused frame of one is the same moment as the other. A stalled clock
 *    counted as playing let the source run on and be jumped back every quarter
 *    second: the same quarter second, over and over, while the 4K result
 *    buffered (measured in Chromium 2026-09-26).
 *  - A paused follower is started again ON the clock's moment, never nudged up
 *    to it over seconds.
 *  - A follower that is seeking or buffering is left to load. A new seek every
 *    tick restarts the load it is waiting on (13 seeks in about five seconds,
 *    measured); once it can play it is jumped or nudged like any other.
 *  - A follower shorter than the clock holds its last frame until the clock
 *    loops; a longer one is put back at the start with it.
 *
 * Below the rule: the clock's reading, its frames (counted from 0) and the
 * moments a take's note names ("0:03.71 (f89)"), which the transport and Quick
 * look's note read the same way.
 *
 * Pure and client-safe: the players are anything with a media element's clock,
 * so the rule is exercised with plain objects in tests.
 */

/** What the rule reads and moves on a player: an HTMLVideoElement, or a test's stand-in. */
export interface LabClockMedia {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  playbackRate: number;
  /** HTMLMediaElement.readyState. A stand-in without it counts as able to play. */
  readonly readyState?: number;
  /** A seek in flight. */
  readonly seeking?: boolean;
  play(): Promise<void> | void;
  pause(): void;
}

/** HTMLMediaElement.HAVE_FUTURE_DATA: below it, a player that is not paused is waiting for data, not playing. */
export const LAB_HAVE_FUTURE_DATA = 3;

/** A follower this far off while playing is jumped to the clock rather than nudged. */
export const LAB_FOLLOW_JUMP_SECONDS = 0.25;

/** A player's length in seconds, or 0 while it is not known (no metadata yet, or a live stream). */
export function labMediaDuration(media: Pick<LabClockMedia, "duration"> | null | undefined): number {
  const duration = media?.duration;
  return typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? duration : 0;
}

/** A player that cannot advance right now, paused or not: seeking, or without data past its current frame. */
export function labMediaStalled(media: Pick<LabClockMedia, "readyState" | "seeking">): boolean {
  return media.seeking === true || (typeof media.readyState === "number" && media.readyState < LAB_HAVE_FUTURE_DATA);
}

/** Where a follower belongs when the clock reads `seconds`: the same moment, or its own last frame. */
export function labFollowerTime(follower: Pick<LabClockMedia, "duration">, seconds: number, frameSeconds: number): number {
  const end = labMediaDuration(follower);
  const moment = Math.max(0, seconds);
  if (end === 0) return moment;
  return moment >= end - frameSeconds ? Math.max(0, end - frameSeconds / 2) : moment;
}

/**
 * Put one follower on the clock's moment: nudged, jumped, or paused on it. `rate` is the speed the clock plays at
 * (Speed, 2026-12-10): the follower plays at it too, and a nudge is a share of it, so at half speed a follower catches
 * up at half the pace.
 */
export function labFollowClock(clock: LabClockMedia, follower: LabClockMedia, frameSeconds: number, rate = 1): void {
  const base = rate > 0 && Number.isFinite(rate) ? rate : 1;
  const end = labMediaDuration(follower);
  const holding = end > 0 && clock.currentTime >= end - frameSeconds;
  const target = labFollowerTime(follower, clock.currentTime, frameSeconds);
  const drift = target - follower.currentTime;
  /* A stalled clock is not moving, whatever `paused` says: the follower waits on its moment with it. */
  if (clock.paused || labMediaStalled(clock) || holding) {
    if (follower.playbackRate !== base) follower.playbackRate = base;
    if (!follower.paused) follower.pause();
    if (Math.abs(drift) > 1e-3) follower.currentTime = target;
    return;
  }
  if (follower.playbackRate !== base && (follower.paused || labMediaStalled(follower))) follower.playbackRate = base;
  if (follower.paused) {
    /* Starting again (after a hold, the clock's stall, or its own load): from the clock's moment, not nudged to it. */
    if (!follower.seeking && Math.abs(drift) > frameSeconds / 2) follower.currentTime = target;
    void Promise.resolve(follower.play()).catch(() => undefined);
    return;
  }
  /* Seeking or buffering: left to load, and put on the clock once it can play. */
  if (labMediaStalled(follower)) return;
  if (Math.abs(drift) > LAB_FOLLOW_JUMP_SECONDS) {
    follower.currentTime = target;
    if (follower.playbackRate !== base) follower.playbackRate = base;
  } else if (Math.abs(drift) > frameSeconds / 2) {
    /* Behind plays faster, ahead plays slower: at most a quarter off, in 0.05 steps, back within about a second. */
    const nudge = Math.sign(drift) * Math.min(0.25, Math.max(0.05, Math.round(Math.abs(drift) * 20) / 20));
    if (follower.playbackRate !== base * (1 + nudge)) follower.playbackRate = base * (1 + nudge);
  } else if (follower.playbackRate !== base) {
    follower.playbackRate = base;
  }
}

function clockText(seconds: number, digits: 1 | 2): string {
  const scale = digits === 2 ? 100 : 10;
  const steps = Math.max(0, Math.floor((Number.isFinite(seconds) ? seconds : 0) * scale + 1e-6));
  const minutes = Math.floor(steps / (60 * scale));
  const rest = (steps % (60 * scale)) / scale;
  return `${minutes}:${rest.toFixed(digits).padStart(digits + 3, "0")}`;
}

/** A clock reading for the transport: minutes, seconds and tenths, never rounded up past the moment shown. */
export function labClockText(seconds: number): string {
  return clockText(seconds, 1);
}

/**
 * The same to the hundredth ("0:03.71"): what the transport's bar and a note's moments read, since a tenth of a
 * second is two or three frames and cannot tell neighbouring frames apart.
 */
export function labClockHundredths(seconds: number): string {
  return clockText(seconds, 2);
}

/*
 * FRAMES COUNT FROM 0 (owner, 2026-11-13: "as I am going frame by frame I cannot tell what number I am on").
 * Frame n is the index ffmpeg selects and "Save frame N" saves (take-frames.tsx), presented from n / fps until
 * (n + 1) / fps: the first frame is 0 and the last of 121 is 120, and at 24 fps frame 89 starts at 3.708 s.
 */

/** The frame a player time shows, for a take whose frame n is presented from n / fps. */
export function labFrameAtTime(seconds: number, fps: number, frames: number): number {
  if (!(fps > 0) || !(frames > 0) || !Number.isFinite(seconds)) return 0;
  return Math.max(0, Math.min(frames - 1, Math.floor(seconds * fps + 1e-3)));
}

/**
 * Where to seek so the player shows frame n: the middle of its display interval. A seek to the frame's own
 * start can show the frame before it (a browser reads the time in whole microseconds, truncated, against a
 * presentation time rounded to them), so a frame step that landed there would read one frame and show another.
 */
export function labTimeOfFrame(frame: number, fps: number): number {
  return fps > 0 ? (frame + 0.5) / fps : 0;
}

/**
 * The clock's reading ON frame n: the first hundredth of a second inside it. A frame lasts longer than a
 * hundredth at any rate up to 100 fps, so the reading names that frame and no other, and a moment written with
 * it (`labMomentText`) reads back (`labNoteMoments`) as the same frame.
 */
export function labFrameClockSeconds(frame: number, fps: number): number {
  return fps > 0 ? Math.ceil((frame / fps) * 100 - 1e-6) / 100 : 0;
}

/** A moment as a note writes it: "0:03.71 (f89)" on a known frame, "0:03.71" when only the time is known. */
export function labMomentText(seconds: number, frame: number | null, fps: number | null): string {
  if (frame !== null && fps && fps > 0) return `${labClockHundredths(labFrameClockSeconds(frame, fps))} (f${frame})`;
  return labClockHundredths(seconds);
}

/** A moment named in a note: where it sits in the text, and the time and frame it names. */
export interface LabNoteMoment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly seconds: number;
  /** The frame it names ("(f89)"), counted from 0; null when it names only a time. */
  readonly frame: number | null;
}

/*
 * A time with a fraction of a second, minutes optional ("0:03.71", "1:05.3", or ":03.7" as one is typed), and
 * the frame after it when there is one ("0:03.71 (f89)"). A clock time without a fraction ("12:30") is not one.
 */
const MOMENT = /(?<![\d:])(\d{1,3})?:([0-5]\d)\.(\d{1,4})(?!\d)(?:\s?\(f(\d{1,6})\))?/g;

/** Every moment a note names, in order. */
export function labNoteMoments(text: string): LabNoteMoment[] {
  const moments: LabNoteMoment[] = [];
  for (const match of text.matchAll(MOMENT)) {
    const start = match.index ?? 0;
    const seconds = Number(match[1] ?? 0) * 60 + Number(`${match[2]}.${match[3]}`);
    moments.push({ start, end: start + match[0].length, text: match[0], seconds, frame: match[4] === undefined ? null : Number(match[4]) });
  }
  return moments;
}

/**
 * Put a moment at the caret (over the selection, when there is one): a space before it when it would otherwise
 * run on from a word, and a space after it unless one follows already. The caret goes after what was put.
 */
export function labInsertMoment(text: string, start: number, end: number, moment: string): { readonly text: string; readonly caret: number } {
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)));
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)));
  const before = from > 0 && !/\s/.test(text[from - 1]) ? " " : "";
  const after = to < text.length && /\s/.test(text[to]) ? "" : " ";
  const put = `${before}${moment}${after}`;
  return { text: `${text.slice(0, from)}${put}${text.slice(to)}`, caret: from + put.length };
}
