/**
 * WHERE THE ADAPTER IS PAINTING (Training Studio §6.3, the Difference view;
 * issue #181). Client-safe and pure.
 *
 * |this preview - step 0's preview| for the same cell and seed, per pixel,
 * from the two PNGs' own decoded pixels (lossless, so no JPEG noise), as a
 * heat image. A MEASUREMENT of two pictures, never a claim about identity:
 * where the pictures differ is where the trained adapter changed what the
 * sampler drew, and nothing more.
 *
 * The FLOOR is the sampler's own noise: the difference between two draws of
 * the same words, seed and weights. It is measured on a run (the S0 smoke's
 * duplicate step-0 cell) and passed in; pixels under it are drawn grey
 * ("within the sampler's own noise"). With no floor measured the view says
 * so, and every difference may be noise. Nothing here invents a floor.
 */

export interface DifferenceResult {
  /** RGBA, the heat image (same size as the inputs). */
  readonly heat: Uint8ClampedArray;
  /** Mean absolute difference over RGB, 0-255. */
  readonly mean: number;
  /** Share of pixels whose difference is above the floor (or above 0 with no floor). */
  readonly changedShare: number;
  readonly floor: number | null;
  readonly width: number;
  readonly height: number;
}

/** A heat ramp from dark to the accent's warm end: black, violet, magenta, amber, white. */
function heatColour(value: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [[0, [8, 8, 16]], [0.25, [92, 40, 180]], [0.5, [220, 40, 140]], [0.75, [245, 180, 70]], [1, [255, 255, 240]]];
  const v = Math.max(0, Math.min(1, value));
  for (let index = 1; index < stops.length; index += 1) {
    const [x1, c1] = stops[index];
    const [x0, c0] = stops[index - 1];
    if (v <= x1) {
      const t = (v - x0) / (x1 - x0);
      return [Math.round(c0[0] + (c1[0] - c0[0]) * t), Math.round(c0[1] + (c1[1] - c0[1]) * t), Math.round(c0[2] + (c1[2] - c0[2]) * t)];
    }
  }
  return stops[stops.length - 1][1];
}

/**
 * The difference of two RGBA buffers of the same size. `floor` (0-255, the
 * mean-over-RGB difference two draws of the same cell measured) greys out
 * what is within it; null draws every difference and the caller says no floor
 * was measured. Differences are scaled so 96 (of 255) is the ramp's top.
 */
export function differenceHeat(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number, floor: number | null): DifferenceResult {
  if (a.length !== b.length || a.length !== width * height * 4) throw new Error("The two pictures are not the same size.");
  const heat = new Uint8ClampedArray(a.length);
  let sum = 0;
  let changed = 0;
  const pixels = width * height;
  for (let p = 0; p < pixels; p += 1) {
    const i = p * 4;
    const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
    sum += d;
    const above = floor === null ? d > 0 : d > floor;
    if (above) changed += 1;
    if (floor !== null && !above) {
      const grey = 40 + Math.round(d / 4);
      heat[i] = grey;
      heat[i + 1] = grey;
      heat[i + 2] = grey;
    } else {
      const [r, g, bl] = heatColour(d / 96);
      heat[i] = r;
      heat[i + 1] = g;
      heat[i + 2] = bl;
    }
    heat[i + 3] = 255;
  }
  return { heat, mean: pixels ? sum / pixels : 0, changedShare: pixels ? changed / pixels : 0, floor, width, height };
}
