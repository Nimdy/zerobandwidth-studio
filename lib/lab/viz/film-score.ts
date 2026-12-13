import type { FilmCutView, FilmNeedleSlot } from "@/lib/film/soundtrack-model";
import { isFilmNeedle } from "@/lib/film/soundtrack-model";

/**
 * THE SCORE'S GEOMETRY (client-safe, pure): song time across, one system per
 * row, the same x for every row so a beat, a cut and a clip's sound line up
 * by construction.
 */

/** Zoom steps: 1 fits the film to the width; each step doubles the seconds' width. */
export const FILM_SCORE_ZOOMS = [1, 2, 4, 8] as const;
export type FilmScoreZoom = (typeof FILM_SCORE_ZOOMS)[number];

/** A second is never narrower than this, so a phone scrolls the score rather than crushing it (a 3:17 film fits 1440 px at Fit). */
export const FILM_SCORE_MIN_PX_PER_SECOND = 3;

export interface FilmScoreGeometry {
  readonly width: number;
  readonly pxPerSecond: number;
  readonly duration: number;
  x(seconds: number): number;
  seconds(x: number): number;
}

export function filmScoreGeometry(duration: number, containerWidth: number, zoom: number): FilmScoreGeometry {
  const seconds = duration > 0 ? duration : 1;
  const fit = Math.max(1, containerWidth) / seconds;
  const pxPerSecond = Math.max(FILM_SCORE_MIN_PX_PER_SECOND, fit) * Math.max(1, zoom);
  const width = Math.ceil(seconds * pxPerSecond);
  return {
    width,
    pxPerSecond,
    duration: seconds,
    x: (value) => value * pxPerSecond,
    seconds: (x) => Math.max(0, Math.min(seconds, x / pxPerSecond)),
  };
}

/**
 * The cut playing at a film second (cuts in order), or -1 between or after
 * them. Song positions are stored to six decimals and a frame's time is
 * k/fps exactly, so the edges are compared to a tenth of a millisecond: the
 * frame a cut starts on belongs to that cut, not to the one before.
 */
export function cutAt(cuts: readonly Pick<FilmCutView, "start" | "end">[], seconds: number): number {
  for (let index = cuts.length - 1; index >= 0; index -= 1) {
    if (cuts[index].start <= seconds + 1e-4) return seconds < cuts[index].end - 1e-4 ? index : -1;
  }
  return -1;
}

/**
 * A NEEDLE ON ITS AXIS. The statistic is a correlation, so the axis is fixed
 * at [-0.4, 1]: every shot's band is drawn on the same ruler, and a band that
 * sits high (a null that often correlates) is visibly high.
 */
export const FILM_NEEDLE_AXIS = { min: -0.4, max: 1 } as const;

export interface FilmNeedleGlyph {
  readonly state: "needle" | "none";
  /** 0..1 along the axis. */
  readonly band: readonly [number, number] | null;
  readonly needle: number | null;
  readonly beyond: boolean;
  readonly percentile: number | null;
  readonly reason: string | null;
}

function along(value: number): number {
  return Math.max(0, Math.min(1, (value - FILM_NEEDLE_AXIS.min) / (FILM_NEEDLE_AXIS.max - FILM_NEEDLE_AXIS.min)));
}

export function filmNeedleGlyph(slot: FilmNeedleSlot | null | undefined): FilmNeedleGlyph {
  if (!isFilmNeedle(slot)) {
    return { state: "none", band: null, needle: null, beyond: false, percentile: null, reason: slot && "state" in slot ? slot.state : "not measured" };
  }
  const band = slot.null.p5 !== null && slot.null.p95 !== null ? ([along(slot.null.p5), along(slot.null.p95)] as const) : null;
  return {
    state: "needle",
    band,
    needle: slot.r === null ? null : along(slot.r),
    beyond: slot.beyond,
    percentile: slot.percentile,
    reason: slot.r === null ? "no statistic (a flat envelope)" : slot.enoughDraws ? null : "too few null draws for a verdict",
  };
}

/**
 * THE SPECTROGRAM'S COLOURS, from theme tokens. The PNG's grey is absolute
 * dBFS ((dBFS + 100) / 100); the ramp runs from the page background (silence)
 * through the brand's violet and magenta and the warm signal to the text
 * colour (full scale), so it inverts with a light theme instead of fighting it.
 */
export function filmSpectrogramRamp(stops: readonly string[]): Uint8ClampedArray {
  const colours = stops.map(parseColour).filter((colour): colour is [number, number, number] => colour !== null);
  const ramp = new Uint8ClampedArray(256 * 4);
  if (colours.length === 0) {
    for (let value = 0; value < 256; value += 1) ramp.set([value, value, value, 255], value * 4);
    return ramp;
  }
  for (let value = 0; value < 256; value += 1) {
    const position = (value / 255) * (colours.length - 1);
    const low = Math.floor(position);
    const high = Math.min(colours.length - 1, low + 1);
    const mix = position - low;
    for (let channel = 0; channel < 3; channel += 1) {
      ramp[value * 4 + channel] = Math.round(colours[low][channel] * (1 - mix) + colours[high][channel] * mix);
    }
    ramp[value * 4 + 3] = 255;
  }
  return ramp;
}

export function parseColour(text: string): [number, number, number] | null {
  const value = text.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].split("").map((digit) => digit + digit).join("") : hex[1];
    return [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(value);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** m:ss.s for a film second. */
export function filmClockText(seconds: number): string {
  const value = Math.max(0, seconds);
  const minutes = Math.floor(value / 60);
  return `${minutes}:${(value - minutes * 60).toFixed(1).padStart(4, "0")}`;
}
