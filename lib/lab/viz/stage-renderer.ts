import type { PointLayout, StageBlock, StageCamera, StageLook } from "@/lib/lab/viz/stage-scene";

/**
 * WHAT A STAGE RENDERER TAKES (client-safe types and the volume builders),
 * shared by the WebGL2 renderer (stage-gl.ts) and the Canvas2D fallback
 * (stage-2d.ts), so the two draw the same scene from the same data.
 */

/**
 * The take as a volume the block's faces sample: `atlas` is the JPEG atlas
 * repacked into slices (display only), `lattice` the latent-group means
 * (measured, one slice per latent frame). RGB, row-major, slice after slice.
 */
export interface StageVolume {
  readonly kind: "atlas" | "lattice";
  readonly width: number;
  readonly height: number;
  readonly slices: number;
  /** For an atlas: every `stride`-th frame is a slice. For a lattice: 8 (its slices are latent groups). */
  readonly stride: number;
  readonly data: Uint8Array;
}

export interface StageData {
  readonly block: StageBlock;
  readonly layout: PointLayout;
  /** One RGB per point from the lattice, or null while it loads (or when its grid differs). */
  readonly colors: Uint8Array | null;
  readonly volume: StageVolume | null;
  readonly frames: number;
}

export interface StageTheme {
  readonly background: readonly [number, number, number];
  readonly make: readonly [number, number, number];
  readonly line: readonly [number, number, number];
  readonly accent: readonly [number, number, number];
}

export interface StageFrameInput {
  readonly camera: StageCamera;
  readonly look: StageLook;
  /** Seconds of the shown clock: the depiction's wander is a function of it, so a paused clock is a still picture. */
  readonly displaySec: number;
  /** Keep fractions of the block: x from the left, y from the bottom (the top face is the cut). */
  readonly cut: { readonly x: number; readonly y: number };
  readonly frames: number;
  readonly frame: number;
  readonly video: HTMLVideoElement | null;
  readonly theme: StageTheme;
  /** Stage-2 cell size (world units) and the stage-1 cell before the split. */
  readonly bloomEnabled: boolean;
  /** Draw at most this many points (adaptive quality halves it, never below 16,384 or the parents). */
  readonly pointBudget: number;
}

export interface StageRenderer {
  readonly kind: "webgl2" | "canvas2d";
  setData(data: StageData): void;
  resize(width: number, height: number): void;
  render(input: StageFrameInput): void;
  dispose(): void;
}

/** Repack an atlas image's pixels (RGBA, the whole atlas) into RGB slices, shrinking by `shrink` per side. */
export function atlasVolume(
  pixels: Uint8ClampedArray,
  atlasWidth: number,
  layout: { readonly tileWidth: number; readonly tileHeight: number; readonly columns: number; readonly frames: number; readonly stride: number },
  shrink = 1,
): StageVolume {
  const step = Math.max(1, Math.floor(shrink));
  const width = Math.max(1, Math.floor(layout.tileWidth / step));
  const height = Math.max(1, Math.floor(layout.tileHeight / step));
  const slices = layout.frames;
  const data = new Uint8Array(width * height * slices * 3);
  for (let slice = 0; slice < slices; slice += 1) {
    const column = slice % layout.columns;
    const row = Math.floor(slice / layout.columns);
    for (let y = 0; y < height; y += 1) {
      const sourceRow = (row * layout.tileHeight + y * step) * atlasWidth;
      for (let x = 0; x < width; x += 1) {
        const source = (sourceRow + column * layout.tileWidth + x * step) * 4;
        const target = ((slice * height + y) * width + x) * 3;
        data[target] = pixels[source];
        data[target + 1] = pixels[source + 1];
        data[target + 2] = pixels[source + 2];
      }
    }
  }
  return { kind: "atlas", width, height, slices, stride: layout.stride, data };
}

export function latticeVolume(lattice: { readonly data: Uint8Array; readonly gridWidth: number; readonly gridHeight: number; readonly latentFrames: number }): StageVolume {
  return { kind: "lattice", width: lattice.gridWidth, height: lattice.gridHeight, slices: lattice.latentFrames, stride: 8, data: lattice.data };
}

/** The slice of a volume a film frame shows (the lattice's slices are latent groups: frame 0 alone, then 8k-7..8k). */
export function volumeSliceOf(volume: StageVolume, frame: number): number {
  if (volume.kind === "lattice") return Math.min(volume.slices - 1, frame <= 0 ? 0 : Math.ceil(frame / 8));
  return Math.min(volume.slices - 1, Math.max(0, Math.round(frame / volume.stride)));
}
