import { pointLight, project, type Mat4, type Vec3 } from "@/lib/lab/viz/stage-scene";
import { volumeSliceOf, type StageData, type StageFrameInput, type StageRenderer, type StageVolume } from "@/lib/lab/viz/stage-renderer";

/**
 * THE STAGE WITHOUT WEBGL2 (client-only): the same scene from the same data,
 * drawn with Canvas2D. The points are projected with the same camera and
 * splatted back to front into one ImageData (no per-point path calls),
 * adding while noisy and covering one another (alpha-over) as decode settles,
 * as the WebGL2 stage does; the glow
 * is a blurred second copy, and each face of the block is its volume slice
 * mapped onto two affine triangles (perspective is approximated per
 * triangle, which a face this size hides). Slower and softer than WebGL2,
 * never missing a layer.
 */

function hash(seed: number, k: number): number {
  const value = Math.sin(seed * 91.3458 + k * 47.853) * 43758.5453;
  return value - Math.floor(value);
}

function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

type Corner = readonly [number, number, number];

interface FaceSpec {
  readonly id: number;
  /** Corners in normalized (x, y, t), outside-counter-clockwise. */
  readonly corners: readonly [Corner, Corner, Corner, Corner];
}

const FACES: readonly FaceSpec[] = [
  { id: 0, corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
  { id: 1, corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
  { id: 2, corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { id: 3, corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { id: 4, corners: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]] },
  { id: 5, corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
];

function affineTriangle(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  p: readonly [number, number][],
  uv: readonly [number, number][],
): void {
  const [[x0, y0], [x1, y1], [x2, y2]] = p;
  const [[u0, v0], [u1, v1], [u2, v2]] = uv;
  const det = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
  if (Math.abs(det) < 1e-9) return;
  const a = (x0 * (v1 - v2) + x1 * (v2 - v0) + x2 * (v0 - v1)) / det;
  const b = (y0 * (v1 - v2) + y1 * (v2 - v0) + y2 * (v0 - v1)) / det;
  const c = (x0 * (u2 - u1) + x1 * (u0 - u2) + x2 * (u1 - u0)) / det;
  const d = (y0 * (u2 - u1) + y1 * (u0 - u2) + y2 * (u1 - u0)) / det;
  const e = (x0 * (u1 * v2 - u2 * v1) + x1 * (u2 * v0 - u0 * v2) + x2 * (u0 * v1 - u1 * v0)) / det;
  const f = (y0 * (u1 * v2 - u2 * v1) + y1 * (u2 * v0 - u0 * v2) + y2 * (u0 * v1 - u1 * v0)) / det;
  ctx.save();
  ctx.beginPath();
  /* A hair of overdraw along the shared diagonal hides the seam between the two triangles. */
  const cx = (x0 + x1 + x2) / 3;
  const cy = (y0 + y1 + y2) / 3;
  const grow = (x: number, y: number): [number, number] => {
    const dx = x - cx;
    const dy = y - cy;
    const length = Math.hypot(dx, dy) || 1;
    return [x + (dx / length) * 0.6, y + (dy / length) * 0.6];
  };
  ctx.moveTo(...grow(x0, y0));
  ctx.lineTo(...grow(x1, y1));
  ctx.lineTo(...grow(x2, y2));
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}

export function create2dStage(canvas: HTMLCanvasElement): StageRenderer {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas2D is not available.");
  const points = document.createElement("canvas");
  const pointsCtx = points.getContext("2d");
  if (!pointsCtx) throw new Error("Canvas2D is not available.");
  let data: StageData | null = null;
  let width = 1;
  let height = 1;
  let image: ImageData | null = null;
  /* Per point, computed once: the wander's three phases and speeds (the same hash the WebGL2 shader uses). */
  let wander: Float32Array = new Float32Array(0);
  /* The points by slab: back first (for a camera in front of the block) and front first. */
  let backFirst: Uint32Array = new Uint32Array(0);
  let frontFirst: Uint32Array = new Uint32Array(0);
  /* Splat kernels by radius, computed once. */
  const kernels = [0, 1, 2].map((radius) => {
    const size = radius * 2 + 1;
    const weights = new Float32Array(size * size);
    for (let dy = -radius; dy <= radius; dy += 1) for (let dx = -radius; dx <= radius; dx += 1) {
      weights[(dy + radius) * size + dx + radius] = radius === 0 ? 1 : Math.exp(-((dx * dx + dy * dy) / (radius * radius + 0.5)) * 1.5);
    }
    return weights;
  });
  const sliceCache = new Map<string, HTMLCanvasElement>();

  function sliceCanvas(key: string, w: number, h: number, fill: (pixels: Uint8ClampedArray) => void): HTMLCanvasElement {
    const known = sliceCache.get(key);
    if (known) return known;
    const surface = document.createElement("canvas");
    surface.width = Math.max(1, w);
    surface.height = Math.max(1, h);
    const surfaceCtx = surface.getContext("2d")!;
    const pixels = surfaceCtx.createImageData(surface.width, surface.height);
    fill(pixels.data);
    surfaceCtx.putImageData(pixels, 0, 0);
    if (sliceCache.size > 48) sliceCache.delete(sliceCache.keys().next().value as string);
    sliceCache.set(key, surface);
    return surface;
  }

  /* Each face's picture: (u, v) on it maps to (x, y) of the frame, or to time along the depth. */
  function faceImage(volume: StageVolume, face: number, extents: { min: Corner; max: Corner }, frames: number): { image: HTMLCanvasElement; uv: (corner: Corner) => [number, number] } {
    const { width: w, height: h, slices, data: bytes } = volume;
    const sliceAt = (t: number) => volumeSliceOf(volume, Math.round(t * Math.max(0, frames - 1)));
    const at = (slice: number, x: number, y: number) => ((slice * h + y) * w + x) * 3;
    if (face === 0 || face === 1) {
      const slice = sliceAt(face === 0 ? extents.min[2] : 1);
      const image = sliceCanvas(`xy:${slice}`, w, h, (pixels) => {
        for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
          const from = at(slice, x, y);
          const to = (y * w + x) * 4;
          pixels[to] = bytes[from]; pixels[to + 1] = bytes[from + 1]; pixels[to + 2] = bytes[from + 2]; pixels[to + 3] = 255;
        }
      });
      return { image, uv: (corner) => [corner[0] * w, corner[1] * h] };
    }
    if (face === 4 || face === 5) {
      const row = Math.min(h - 1, Math.floor((face === 4 ? extents.min[1] : 1) * h - (face === 5 ? 1 : 0)));
      const image = sliceCanvas(`xt:${row}`, w, slices, (pixels) => {
        for (let s = 0; s < slices; s += 1) for (let x = 0; x < w; x += 1) {
          const from = at(s, x, Math.max(0, row));
          const to = (s * w + x) * 4;
          pixels[to] = bytes[from]; pixels[to + 1] = bytes[from + 1]; pixels[to + 2] = bytes[from + 2]; pixels[to + 3] = 255;
        }
      });
      return { image, uv: (corner) => [corner[0] * w, (volume.kind === "lattice" ? corner[2] : corner[2]) * slices] };
    }
    const column = Math.min(w - 1, Math.floor((face === 3 ? extents.max[0] : 0) * w - (face === 3 ? 1 : 0)));
    const image = sliceCanvas(`yt:${column}`, slices, h, (pixels) => {
      for (let y = 0; y < h; y += 1) for (let s = 0; s < slices; s += 1) {
        const from = at(s, Math.max(0, column), y);
        const to = (y * slices + s) * 4;
        pixels[to] = bytes[from]; pixels[to + 1] = bytes[from + 1]; pixels[to + 2] = bytes[from + 2]; pixels[to + 3] = 255;
      }
    });
    return { image, uv: (corner) => [corner[2] * slices, corner[1] * h] };
  }

  function world(corner: Corner, block: StageData["block"]): Vec3 {
    return [(corner[0] * 2 - 1) * block.halfWidth, (1 - corner[1] * 2) * block.halfHeight, block.depth / 2 - corner[2] * block.depth];
  }

  function render(input: StageFrameInput): void {
    if (!data) return;
    const { block, layout } = data;
    const matrix: Mat4 = input.camera.viewProjection;
    const [br, bg, bb] = input.theme.background;
    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.globalAlpha = 1;
    ctx!.globalCompositeOperation = "source-over";
    ctx!.fillStyle = `rgb(${Math.round(br * 255)}, ${Math.round(bg * 255)}, ${Math.round(bb * 255)})`;
    ctx!.fillRect(0, 0, width, height);

    const x = Math.min(1, Math.max(0.02, input.cut.x));
    const y = Math.min(1, Math.max(0.02, input.cut.y));
    const extents = { min: [0, 1 - y, Math.min(0.999, Math.max(0, input.look.frontT))] as Corner, max: [x, 1, 1] as Corner };
    const box = (corner: Corner): Corner => [
      extents.min[0] + (extents.max[0] - extents.min[0]) * corner[0],
      extents.min[1] + (extents.max[1] - extents.min[1]) * corner[1],
      extents.min[2] + (extents.max[2] - extents.min[2]) * corner[2],
    ];

    /* Edges. */
    const [lr, lg, lb] = input.theme.line;
    ctx!.strokeStyle = `rgba(${Math.round(lr * 255)}, ${Math.round(lg * 255)}, ${Math.round(lb * 255)}, ${0.55 * (1 - input.look.faceAlpha * 0.6)})`;
    ctx!.lineWidth = 1;
    const cube: Corner[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
    const projected = cube.map((corner) => project(matrix, world(box(corner), block), width, height));
    ctx!.beginPath();
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) {
      const pa = projected[a];
      const pb = projected[b];
      if (!pa || !pb) continue;
      ctx!.moveTo(pa.x, pa.y);
      ctx!.lineTo(pb.x, pb.y);
    }
    ctx!.stroke();

    /* Points: splatted additively into one image. */
    const alpha = input.look.pointAlpha;
    if (alpha > 0.001) {
      if (!image || image.width !== width || image.height !== height) image = pointsCtx!.createImageData(width, height);
      const pixels = image.data;
      pixels.fill(0);
      const attributes = layout.attributes;
      const colours = data.colors;
      const split = layout.parent ? smoothstep(input.look.split) : 1;
      const settle = colours ? input.look.settle : 0;
      const make = input.theme.make;
      const noiseBase = input.look.noise;
      const mask = input.look.slab0Mask;
      const time = input.displaySec;
      const cellWorld = (2 * block.halfHeight / layout.grid.height) * (split > 0.5 ? 1 : 2);
      const drawn = input.look.split <= 0.001 && layout.parent ? layout.count : Math.min(layout.count, Math.max(16_384, input.pointBudget));
      const step = drawn >= layout.count ? 1 : layout.count / drawn;
      const intensity = pointLight(noiseBase, layout).intensity;
      const over = input.look.over;
      const sorted = input.camera.eye[2] >= 0 ? backFirst : frontFirst;
      for (let f = 0; f < layout.count; f += step) {
        const index = sorted[Math.floor(f)] ?? Math.floor(f);
        const base = index * 8;
        const child = attributes[base + 5];
        const visible = child < 0.5 ? 1 : split;
        if (visible <= 0.02) continue;
        const px = attributes[base + 3] + (attributes[base] - attributes[base + 3]) * split;
        const py = attributes[base + 4] + (attributes[base + 1] - attributes[base + 4]) * split;
        const slab0 = attributes[base + 7] > 0.5;
        const noise = noiseBase * (slab0 && mask !== null ? mask : 1);
        const w = index * 6;
        const wx = noise > 0 ? Math.sin(wander[w] + wander[w + 3] * time) * noise * 0.55 : 0;
        const wy = noise > 0 ? Math.sin(wander[w + 1] + wander[w + 4] * time) * noise * 0.55 : 0;
        const wz = noise > 0 ? Math.sin(wander[w + 2] + wander[w + 5] * time) * noise * 0.42 : 0;
        const point = project(matrix, [px * block.halfWidth + wx, py * block.halfHeight + wy, block.depth / 2 - attributes[base + 2] * block.depth + wz], width, height);
        if (!point) continue;
        const own = Math.max(settle, slab0 && mask !== null && colours ? 0.9 : 0);
        const brightness = 0.55 + 0.45 * noise;
        let r = make[0] * brightness * 255;
        let g = make[1] * brightness * 255;
        let b = make[2] * brightness * 255;
        if (colours && own > 0) {
          r += (colours[index * 3] - r) * own;
          g += (colours[index * 3 + 1] - g) * own;
          b += (colours[index * 3 + 2] - b) * own;
        }
        const weight = alpha * visible * intensity;
        const radius = Math.max(0, Math.min(2, Math.round((cellWorld * 0.3 * height) / (2 * Math.tan(0.31) * point.w))));
        const kernel = kernels[radius];
        const span = radius * 2 + 1;
        const cx = Math.round(point.x);
        const cy = Math.round(point.y);
        for (let dy = -radius; dy <= radius; dy += 1) {
          const yy = cy + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -radius; dx <= radius; dx += 1) {
            const xx = cx + dx;
            if (xx < 0 || xx >= width) continue;
            const a = Math.min(1, weight * kernel[(dy + radius) * span + dx + radius]);
            const o = (yy * width + xx) * 4;
            const keep = 1 - over * a;
            pixels[o] = pixels[o] * keep + r * a;
            pixels[o + 1] = pixels[o + 1] * keep + g * a;
            pixels[o + 2] = pixels[o + 2] * keep + b * a;
            pixels[o + 3] = 255;
          }
        }
      }
      pointsCtx!.putImageData(image, 0, 0);
      ctx!.globalCompositeOperation = "lighter";
      ctx!.drawImage(points, 0, 0);
      const glow = input.bloomEnabled ? input.look.bloom * alpha : 0;
      if (glow > 0.01) {
        ctx!.filter = `blur(${Math.max(4, Math.round(height / 90))}px)`;
        ctx!.globalAlpha = Math.min(1, glow * 0.9);
        ctx!.drawImage(points, 0, 0);
        ctx!.filter = "none";
        ctx!.globalAlpha = 1;
      }
      ctx!.globalCompositeOperation = "source-over";
    }

    /* Faces: slices on affine triangles, the outside only. */
    if (input.look.faceAlpha > 0.001 && data.volume) {
      ctx!.globalAlpha = input.look.faceAlpha;
      for (const face of FACES) {
        const corners = face.corners.map(box);
        const screen = corners.map((corner) => project(matrix, world(corner, block), width, height));
        if (screen.some((point) => !point)) continue;
        const s = screen as { x: number; y: number }[];
        const area = (s[1].x - s[0].x) * (s[2].y - s[0].y) - (s[2].x - s[0].x) * (s[1].y - s[0].y);
        if (area >= 0) continue;
        const videoFace = face.id === 0 && input.look.videoFront && input.video && input.video.readyState >= 2 && input.video.videoWidth > 0;
        const picture = videoFace
          ? { image: input.video as CanvasImageSource, uv: (corner: Corner) => [corner[0] * input.video!.videoWidth, corner[1] * input.video!.videoHeight] as [number, number] }
          : faceImage(data.volume, face.id, extents, input.frames);
        const uv = corners.map((corner) => picture.uv(corner));
        const p = s.map((point) => [point.x, point.y] as [number, number]);
        affineTriangle(ctx!, picture.image, [p[0], p[1], p[2]], [uv[0], uv[1], uv[2]]);
        affineTriangle(ctx!, picture.image, [p[0], p[2], p[3]], [uv[0], uv[2], uv[3]]);
      }
      ctx!.globalAlpha = 1;
    }
  }

  return {
    kind: "canvas2d",
    setData(next) {
      data = next;
      sliceCache.clear();
      const { attributes, count, stride } = next.layout;
      wander = new Float32Array(count * 6);
      for (let index = 0; index < count; index += 1) {
        const seed = attributes[index * stride + 6] * 1000;
        const w = index * 6;
        wander[w] = hash(seed, 1) * 6.28318;
        wander[w + 1] = hash(seed, 2) * 6.28318;
        wander[w + 2] = hash(seed, 3) * 6.28318;
        wander[w + 3] = 0.9 + hash(seed, 4) * 1.4;
        wander[w + 4] = 0.8 + hash(seed, 5) * 1.3;
        wander[w + 5] = 0.7 + hash(seed, 6) * 1.2;
      }
      const byDepth = Array.from({ length: count }, (_, index) => index).sort((a, b) => attributes[b * stride + 2] - attributes[a * stride + 2]);
      backFirst = Uint32Array.from(byDepth);
      frontFirst = Uint32Array.from(byDepth.reverse());
    },
    resize(nextWidth, nextHeight) {
      width = Math.max(1, Math.floor(nextWidth));
      height = Math.max(1, Math.floor(nextHeight));
      canvas.width = width;
      canvas.height = height;
      points.width = width;
      points.height = height;
      image = null;
    },
    render,
    dispose() { sliceCache.clear(); },
  };
}
