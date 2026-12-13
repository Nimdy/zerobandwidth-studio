import { NAMED_COLOURS } from "./named-colours";

/**
 * A LIBRARY PLACE'S COLOURS, MEASURED FROM ITS PICTURE (owner, 2026-11-16: "if
 * I didnt have a location created already... then the colors gnerating make
 * sense... but I do have locations created"). A place the artist already made
 * has a picture, and the colours in that picture are a fact, not a proposal:
 * every pixel of a small copy is binned to the NEAREST name in the shared
 * named-colour vocabulary (CIELAB, D65, ΔE76), and each name reports the share
 * of pixels it took. So the name is always one the passes may use and the hex
 * is always the vocabulary's own (W9: a hex is never a model's), while
 * `measuredHex` keeps the mean of the pixels actually binned there.
 *
 * MEASUREMENT, NOT A MODEL GUESS, and labelled `method: "measured"` wherever it
 * travels. It measures what the picture contains, not what the place should be
 * graded to: a dark room reports its darks.
 *
 * Pure: the server half (`film-library-server.ts`) decodes and downsizes the
 * image with sharp and caches the result by the image's content hash.
 */

export const FILM_LIBRARY_PALETTE_METHOD = Object.freeze({
  /** Bumped when the measurement changes, so a recorded palette names the rule that made it. */
  id: "nearest-named-cielab@1",
  /** The longest side of the copy that is measured, in pixels. */
  side: 64,
  /** At most this many names per place, largest share first. */
  maxColours: 8,
  /** A name taking less of the picture than this is not reported. */
  minShare: 0.01,
});

export interface FilmLibraryMeasuredColour {
  /** A name from the named-colour vocabulary. */
  readonly name: string;
  /** The vocabulary's hex for that name, never a model's. */
  readonly hex: string;
  /** The approximate share of the picture's pixels nearest this name, 0..1, two decimals. */
  readonly share: number;
  /** The mean of the pixels binned to this name, as measured. */
  readonly measuredHex: string;
}

export interface FilmLibraryMeasuredPalette {
  readonly method: "measured";
  readonly rule: string;
  /** The SHA-256 of the exact image bytes measured: the cache key and the evidence. */
  readonly imageSha256: string;
  readonly colours: readonly FilmLibraryMeasuredColour[];
}

type Lab = readonly [number, number, number];

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function labOf(r: number, g: number, b: number): Lab {
  const R = linear(r), G = linear(g), B = linear(b);
  const x = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
  const y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
  const z = (R * 0.0193339 + G * 0.119192 + B * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function hexOf(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map((value) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, "0")).join("").toUpperCase();
}

let vocabularyLab: { readonly name: string; readonly hex: string; readonly lab: Lab }[] | null = null;
function vocabulary() {
  vocabularyLab ??= NAMED_COLOURS.map((colour) => {
    const value = Number.parseInt(colour.hex.slice(1), 16);
    return { name: colour.name, hex: colour.hex, lab: labOf((value >> 16) & 255, (value >> 8) & 255, value & 255) };
  });
  return vocabularyLab;
}

/** The vocabulary entry nearest one sRGB colour (ΔE76 in CIELAB); ties keep the earlier name. */
export function nearestNamedColour(r: number, g: number, b: number): { readonly name: string; readonly hex: string } {
  const lab = labOf(r, g, b), names = vocabulary();
  let best = 0, bestDistance = Infinity;
  for (let at = 0; at < names.length; at += 1) {
    const [L, A, B] = names[at].lab;
    const distance = (L - lab[0]) ** 2 + (A - lab[1]) ** 2 + (B - lab[2]) ** 2;
    if (distance < bestDistance) { bestDistance = distance; best = at; }
  }
  return { name: names[best].name, hex: names[best].hex };
}

/**
 * The named colours of interleaved 8-bit pixels (`channels` 3 or 4; with 4, a
 * pixel under half opacity is not part of the picture). Deterministic: the same
 * pixels always report the same names, shares and order.
 */
export function measureNamedPalette(pixels: Uint8Array, channels: number): readonly FilmLibraryMeasuredColour[] {
  if (channels !== 3 && channels !== 4) throw new Error("A measured palette reads 3- or 4-channel pixels.");
  const nearestByKey = new Map<number, number>();
  const names = vocabulary();
  const bins = names.map(() => ({ n: 0, r: 0, g: 0, b: 0 }));
  let total = 0;
  for (let at = 0; at + channels <= pixels.length; at += channels) {
    if (channels === 4 && pixels[at + 3] < 128) continue;
    const r = pixels[at], g = pixels[at + 1], b = pixels[at + 2];
    const key = (r << 16) | (g << 8) | b;
    let index = nearestByKey.get(key);
    if (index === undefined) {
      const nearest = nearestNamedColour(r, g, b);
      index = names.findIndex((entry) => entry.name === nearest.name);
      nearestByKey.set(key, index);
    }
    const bin = bins[index];
    bin.n += 1; bin.r += r; bin.g += g; bin.b += b;
    total += 1;
  }
  if (total === 0) return [];
  return bins
    .map((bin, index) => ({ bin, index }))
    .filter(({ bin }) => bin.n / total >= FILM_LIBRARY_PALETTE_METHOD.minShare)
    .sort((a, b) => b.bin.n - a.bin.n || a.index - b.index)
    .slice(0, FILM_LIBRARY_PALETTE_METHOD.maxColours)
    .map(({ bin, index }) => ({
      name: names[index].name,
      hex: names[index].hex,
      share: Math.round((bin.n / total) * 100) / 100,
      measuredHex: hexOf(bin.r / bin.n, bin.g / bin.n, bin.b / bin.n),
    }));
}
