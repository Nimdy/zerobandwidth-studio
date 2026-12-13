/**
 * THE TAKE'S OWN PIXELS, REDUCED FOR THE VISUALIZE TAB (pure, client-safe
 * arithmetic; the ffmpeg read is lib/lab/viz/pixels-server.ts).
 *
 * One decode of the output file, area-downscaled to a whole multiple of the
 * latent grid (the output's width and height over 32), gives three things:
 *
 *   lattice  one colour per latent position: the mean over each 32 x 32 pixel
 *            cell and over the frames one latent frame decodes to. LTX's
 *            causal VAE decodes latent frame 0 to pixel frame 0 alone and
 *            latent frame k to pixel frames 8k-7 .. 8k, so those are the
 *            groups (not 0-7, 8-15: that grouping is off by the first frame).
 *   atlas    small copies of the frames, tiled, for the space-time block's
 *            faces. DISPLAY ONLY: it is JPEG-compressed later, so no number is
 *            ever computed from it.
 *   stats    per frame: the mean colour, the Rec. 709 luma of that mean, and
 *            the mean absolute change from the previous frame (null for
 *            frame 0, which has none).
 *
 * Every value here is computed from the rgb24 decode, never from the atlas.
 */

export const LAB_PIXELS_VERSION = 1;
export const LAB_LATENT_CELL = 32;
export const LAB_PIXELS_DECODE_TARGET_WIDTH = 480;
export const LAB_ATLAS_MAX_WIDTH = 3600;
export const LAB_ATLAS_MAX_HEIGHT = 2048;
/** WebGL2 guarantees at least 256 layers of a 3D texture; the atlas never holds more tiles. */
export const LAB_ATLAS_MAX_TILES = 256;
export const LAB_ATLAS_JPEG_QUALITY = 85;

/** The latent frame a pixel frame decodes from: 0 alone, then 8k-7 .. 8k. */
export function latentGroupOf(frame: number): number {
  return frame <= 0 ? 0 : Math.ceil(frame / 8);
}

/** Latent frames for `frames` decoded frames under that grouping. */
export function latentGroupCount(frames: number): number {
  return frames <= 0 ? 0 : latentGroupOf(frames - 1) + 1;
}

export interface LabPixelsGeometry {
  readonly gridWidth: number;
  readonly gridHeight: number;
  /** Decode pixels per latent cell, per side. */
  readonly cell: number;
  readonly decodeWidth: number;
  readonly decodeHeight: number;
}

/** The decode size: the latent grid times the largest whole cell that keeps the width at or under 480. */
export function labPixelsGeometry(width: number, height: number): LabPixelsGeometry {
  const gridWidth = Math.max(1, Math.round(width / LAB_LATENT_CELL));
  const gridHeight = Math.max(1, Math.round(height / LAB_LATENT_CELL));
  const cell = Math.max(1, Math.floor(LAB_PIXELS_DECODE_TARGET_WIDTH / gridWidth));
  return { gridWidth, gridHeight, cell, decodeWidth: gridWidth * cell, decodeHeight: gridHeight * cell };
}

export interface LabAtlasLayout {
  readonly tileWidth: number;
  readonly tileHeight: number;
  /** Decode pixels per tile pixel, per side. */
  readonly shrink: number;
  readonly columns: number;
  readonly rows: number;
  readonly stride: number;
  readonly tiles: number;
  readonly width: number;
  readonly height: number;
}

/** The smallest shrink whose tiles, every `stride`-th frame, fit the atlas bounds. */
export function labAtlasLayout(frames: number, decodeWidth: number, decodeHeight: number): LabAtlasLayout {
  const stride = Math.max(1, Math.ceil(frames / LAB_ATLAS_MAX_TILES));
  const tiles = Math.max(1, Math.ceil(frames / stride));
  for (let shrink = 1; shrink <= 64; shrink += 1) {
    const tileWidth = Math.max(1, Math.floor(decodeWidth / shrink));
    const tileHeight = Math.max(1, Math.floor(decodeHeight / shrink));
    const columns = Math.max(1, Math.floor(LAB_ATLAS_MAX_WIDTH / tileWidth));
    const rows = Math.ceil(tiles / columns);
    if (rows * tileHeight <= LAB_ATLAS_MAX_HEIGHT) {
      return { tileWidth, tileHeight, shrink, columns, rows, stride, tiles, width: Math.min(columns, tiles) * tileWidth, height: rows * tileHeight };
    }
  }
  return { tileWidth: 1, tileHeight: 1, shrink: 64, columns: tiles, rows: 1, stride, tiles, width: tiles, height: 1 };
}

export interface LabPixelsResult {
  readonly frames: number;
  readonly lattice: Uint8Array;
  readonly latentFrames: number;
  readonly frameMeans: [number, number, number][];
  readonly luma: number[];
  readonly meanAbsDelta: (number | null)[];
  readonly atlas: Uint8Array;
  readonly atlasLayout: LabAtlasLayout;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Accumulate rgb24 frames of the decode geometry one at a time (the stream is
 * never held whole), then finish into the lattice, the atlas and the stats.
 * `expectedFrames` sizes the atlas; frames past it are still counted into the
 * lattice and the stats.
 */
export function createLabPixelsAccumulator(geometry: LabPixelsGeometry, expectedFrames: number) {
  const { gridWidth, gridHeight, cell, decodeWidth, decodeHeight } = geometry;
  const frameBytes = decodeWidth * decodeHeight * 3;
  const maxGroups = latentGroupCount(Math.max(1, expectedFrames)) + 1;
  let groupSums = new Float64Array(maxGroups * gridHeight * gridWidth * 3);
  let groupFrames = new Uint32Array(maxGroups);
  const layout = labAtlasLayout(Math.max(1, expectedFrames), decodeWidth, decodeHeight);
  const atlas = new Uint8Array(layout.width * layout.height * 3);
  const frameMeans: [number, number, number][] = [];
  const luma: number[] = [];
  const meanAbsDelta: (number | null)[] = [];
  let previous: Uint8Array | null = null;
  let frames = 0;

  function grow(groups: number) {
    if (groups <= groupFrames.length) return;
    const sums = new Float64Array(groups * gridHeight * gridWidth * 3);
    sums.set(groupSums);
    const counts = new Uint32Array(groups);
    counts.set(groupFrames);
    groupSums = sums;
    groupFrames = counts;
  }

  function addFrame(rgb: Uint8Array): void {
    if (rgb.length !== frameBytes) throw new Error(`A decoded frame is ${rgb.length} bytes; ${decodeWidth}x${decodeHeight} rgb24 is ${frameBytes}.`);
    const frame = frames;
    const group = latentGroupOf(frame);
    grow(group + 1);
    groupFrames[group] += 1;
    const base = group * gridHeight * gridWidth * 3;
    let r = 0;
    let g = 0;
    let b = 0;
    let delta = 0;
    for (let y = 0; y < decodeHeight; y += 1) {
      const gy = Math.floor(y / cell);
      const rowOffset = y * decodeWidth * 3;
      for (let x = 0; x < decodeWidth; x += 1) {
        const offset = rowOffset + x * 3;
        const red = rgb[offset];
        const green = rgb[offset + 1];
        const blue = rgb[offset + 2];
        r += red;
        g += green;
        b += blue;
        const cellOffset = base + (gy * gridWidth + Math.floor(x / cell)) * 3;
        groupSums[cellOffset] += red;
        groupSums[cellOffset + 1] += green;
        groupSums[cellOffset + 2] += blue;
        if (previous) delta += Math.abs(red - previous[offset]) + Math.abs(green - previous[offset + 1]) + Math.abs(blue - previous[offset + 2]);
      }
    }
    const pixels = decodeWidth * decodeHeight;
    const mean: [number, number, number] = [round2(r / pixels), round2(g / pixels), round2(b / pixels)];
    frameMeans.push(mean);
    luma.push(round2(0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]));
    meanAbsDelta.push(previous ? round2(delta / (pixels * 3)) : null);

    if (frame % layout.stride === 0) {
      const tile = frame / layout.stride;
      if (tile < layout.tiles) {
        const column = tile % layout.columns;
        const row = Math.floor(tile / layout.columns);
        const shrink = layout.shrink;
        const area = shrink * shrink;
        for (let ty = 0; ty < layout.tileHeight; ty += 1) {
          for (let tx = 0; tx < layout.tileWidth; tx += 1) {
            let sr = 0;
            let sg = 0;
            let sb = 0;
            for (let dy = 0; dy < shrink; dy += 1) {
              const sourceRow = (ty * shrink + dy) * decodeWidth * 3;
              for (let dx = 0; dx < shrink; dx += 1) {
                const offset = sourceRow + (tx * shrink + dx) * 3;
                sr += rgb[offset];
                sg += rgb[offset + 1];
                sb += rgb[offset + 2];
              }
            }
            const target = ((row * layout.tileHeight + ty) * layout.width + column * layout.tileWidth + tx) * 3;
            atlas[target] = Math.round(sr / area);
            atlas[target + 1] = Math.round(sg / area);
            atlas[target + 2] = Math.round(sb / area);
          }
        }
      }
    }
    previous = previous && previous.length === rgb.length ? (previous.set(rgb), previous) : Uint8Array.from(rgb);
    frames += 1;
  }

  function finish(): LabPixelsResult {
    const latentFrames = latentGroupCount(frames);
    const perGroup = gridHeight * gridWidth * 3;
    const lattice = new Uint8Array(latentFrames * perGroup);
    const cellArea = cell * cell;
    for (let group = 0; group < latentFrames; group += 1) {
      const count = groupFrames[group] * cellArea;
      for (let index = 0; index < perGroup; index += 1) {
        lattice[group * perGroup + index] = count > 0 ? Math.round(groupSums[group * perGroup + index] / count) : 0;
      }
    }
    return { frames, lattice, latentFrames, frameMeans, luma, meanAbsDelta, atlas, atlasLayout: layout };
  }

  return { frameBytes, addFrame, finish };
}
