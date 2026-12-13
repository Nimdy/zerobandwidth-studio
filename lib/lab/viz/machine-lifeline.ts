/**
 * THE LIFELINE'S GEOMETRY (pure, client-safe): one linear time axis over the
 * whole journal record, every ComfyUI life a bar on it, every kernel kill a
 * numbered marker above it.
 *
 * Its height is FIXED, whatever the width: the markers stack into at most
 * `MARKER_LEVELS` rows, and past that they overlap, so a narrower window never
 * makes the strip taller, and the page can never loop between a scrollbar and
 * a relayout (the owner's "always trying to scroll and resizing", fixed in the
 * stage-fit commit, must not come back through a new chart).
 *
 * A bar's height is systemd's memory peak for that life (the unit cgroup's
 * charged peak, a recorded number), linear from 0 to `PEAK_SCALE_BYTES`; a
 * life whose Consumed line carried no peak is drawn as an outline of fixed
 * height and says so. The stacking of markers is layout only.
 */

export const MARKER_LEVELS = 4;
export const MARKER_GAP_PX = 18;
export const PEAK_SCALE_BYTES = 128 * 1024 ** 3;
export const BAR_MAX_PX = 34;
export const BAR_MIN_PX = 3;
export const BAR_UNKNOWN_PX = 10;

export interface LifelineAxis {
  readonly startMs: number;
  readonly endMs: number;
  readonly left: number;
  readonly right: number;
  x(ms: number): number;
}

export function lifelineAxis(startMs: number, endMs: number, width: number, left: number, right: number): LifelineAxis {
  const span = Math.max(1, endMs - startMs);
  const inner = Math.max(1, width - left - right);
  return {
    startMs,
    endMs,
    left,
    right: width - right,
    x: (ms: number) => left + ((Math.min(endMs, Math.max(startMs, ms)) - startMs) / span) * inner,
  };
}

/**
 * Markers into levels: each takes the first level whose last marker is at
 * least `gap` px to its left; when no level has room it takes the level whose
 * last marker is furthest left (and overlaps it). Order is kept, so marker N
 * is never above marker N+1 for no reason.
 */
export function stackMarkers(xs: readonly number[], gap = MARKER_GAP_PX, levels = MARKER_LEVELS): number[] {
  const last: number[] = new Array(levels).fill(Number.NEGATIVE_INFINITY);
  return xs.map((x) => {
    let level = last.findIndex((previous) => x - previous >= gap);
    if (level === -1) level = last.indexOf(Math.min(...last));
    last[level] = x;
    return level;
  });
}

/** A life's bar height in px from systemd's memory peak; the fixed outline height when no peak was printed. */
export function lifeBarHeight(peakBytes: number | null): { readonly px: number; readonly recorded: boolean } {
  if (peakBytes === null) return { px: BAR_UNKNOWN_PX, recorded: false };
  const share = Math.max(0, Math.min(1, peakBytes / PEAK_SCALE_BYTES));
  return { px: Math.max(BAR_MIN_PX, Math.round(share * BAR_MAX_PX * 10) / 10), recorded: true };
}

/** The colour token for a life's memory-mode label (studio, d0, d1; as written, any case). */
export function lifeToken(label: string | null): string {
  const key = (label ?? "").toLowerCase();
  if (key === "studio") return "--color-accent";
  if (key === "d0") return "--color-warm";
  if (key === "d1") return "--color-brand-violet";
  return "--color-muted";
}
