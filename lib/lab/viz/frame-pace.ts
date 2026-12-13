/**
 * THE STAGE'S ADAPTIVE QUALITY READS A FRAME RATE, NOT A STALL (pure, client-safe; 2026-09-27).
 *
 * When the stage cannot keep up it gives up its glow, then half its points,
 * then its extra pixels, one level at a time and never back. It used to
 * decide on the MEAN of each sixty gaps between draws, timed when its
 * callback got the thread, so one stall decided it: a 300 ms frame among
 * fifty-nine on time averages 21.4 ms, over the 20 ms line. A hidden tab (no
 * animation frames at all) or a stage scrolled off screen came back as one gap
 * that long, and the take's own opening (the frames decoded, the textures
 * uploaded) is a second or two of slow frames that says nothing about the
 * machine. The owner's stage read "glow off, half the points, 1x pixels".
 * Headless against the live take, with the stage's layout flipping
 * (app/globals.css, stage-fit) it reached that in 5 s from the stage's first
 * frame at 1520x884, and at 1366x768, where the layout held but the rAF gaps
 * had a median of 16.7 ms and a mean of 28, in 5.5 s.
 *
 * Now a window's verdict is its MEDIAN gap between the frames' own timestamps
 * (frameTime), over gaps that are frames at all (a gap longer than
 * PACE_GAP_MAX_MS is a stall, a hidden tab or an off-screen stage, and is not
 * counted), a level goes only after PACE_CONFIRM slow windows in a row, and
 * the count starts over when the scene changes (restartFramePace). A stage
 * that really draws at 30 fps has a median of 33 ms in every window and still
 * steps down, about four seconds in.
 */

/** Gaps in one window. */
export const PACE_WINDOW = 60;
/** A window whose median gap is over this is slow (50 fps). */
export const PACE_SLOW_MS = 20;
/** A gap this long is a stall, a hidden tab or an off-screen stage, never a frame rate. */
export const PACE_GAP_MAX_MS = 250;
/** Slow windows in a row before a level goes. */
export const PACE_CONFIRM = 2;

export interface FramePace {
  gaps: number[];
  last: number | null;
  slowWindows: number;
}

export function createFramePace(): FramePace {
  return { gaps: [], last: null, slowWindows: 0 };
}

/**
 * The animation frame's own time (what requestAnimationFrame was handed, which document.timeline reads during the
 * frame), not the moment the stage's callback got the thread. Measured on the fitted stage headless, the same 567
 * frames had a median gap of 16.7 ms by their timestamps and 19.3 ms by performance.now() in the callback (21 to
 * 25 ms in the opening windows), which alone cost a level at 4.4 s. Outside a frame, or where there is no document
 * timeline, the clock.
 */
export function frameTime(): number {
  const time = globalThis.document?.timeline?.currentTime;
  return typeof time === "number" ? time : (globalThis.performance?.now() ?? Date.now());
}

/** The stage stopped drawing (paused, hidden, off screen): the next frame starts a gap afresh. */
export function breakFramePace(pace: FramePace): void {
  pace.last = null;
}

/** The scene changed (the take's frames, colours or points arrived): what was measured was another scene; start over. */
export function restartFramePace(pace: FramePace): void {
  pace.last = null;
  pace.gaps.length = 0;
  pace.slowWindows = 0;
}

export function medianGap(gaps: readonly number[]): number {
  if (gaps.length === 0) return 0;
  const sorted = [...gaps].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * One animation frame drawn at `nowMs`. Returns true when the stage should
 * give up a level: PACE_CONFIRM full windows in a row whose median gap is
 * slow. The count then starts again.
 */
export function noteFrame(pace: FramePace, nowMs: number): boolean {
  const last = pace.last;
  pace.last = nowMs;
  if (last === null) return false;
  const gap = nowMs - last;
  if (!(gap >= 0) || gap > PACE_GAP_MAX_MS) return false;
  pace.gaps.push(gap);
  if (pace.gaps.length < PACE_WINDOW) return false;
  const slow = medianGap(pace.gaps) > PACE_SLOW_MS;
  pace.gaps.length = 0;
  pace.slowWindows = slow ? pace.slowWindows + 1 : 0;
  if (pace.slowWindows < PACE_CONFIRM) return false;
  pace.slowWindows = 0;
  return true;
}
