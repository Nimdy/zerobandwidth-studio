import type { DevelopState } from "@/lib/lab/viz/develop-script";

/**
 * THE STAGE'S GEOMETRY AND CAMERA (pure, client-safe math shared by the
 * WebGL2 renderer and its Canvas2D fallback).
 *
 * The take is drawn as a block of space and time: x and y are the frame, the
 * depth is time, frame 0 at the front. The latent the Run denoised is that
 * block sampled at its latent positions, one point each: 30 x 17 x 16 = 8,160
 * in stage 1 of a House 1920x1088 five-second take, split 2x2 by the latent
 * upsampler into 60 x 34 x 16 = 32,640 for stage 2. Latent slab k sits at the
 * middle of the pixel frames it decodes to (slab 0 at frame 0 alone).
 *
 * What is drawn and what is recorded differ, and the layers say so: the point
 * COUNT and grid, the σ each step holds, the slab-0 mask, the split and the
 * final colours are the Run's; how a point wanders while it is noisy, the
 * block's proportions in depth and the camera's path are a depiction.
 */

export type Vec3 = readonly [number, number, number];
export type Mat4 = Float32Array;

export const STAGE_FOV_Y = 0.62;

export interface StageBlock {
  /** Half-width (the frame's aspect), half-height 1, and the full depth in world units. */
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly depth: number;
}

/** Depth grows with the take's length, gently, so a 20 s take is deeper than a 5 s one without becoming a corridor. */
export function stageBlock(width: number, height: number, frames: number, fps: number): StageBlock {
  const aspect = width > 0 && height > 0 ? width / height : 16 / 9;
  const seconds = fps > 0 ? frames / fps : 5;
  const depth = Math.min(5, Math.max(1.4, 2.4 * Math.sqrt(Math.max(0.2, seconds) / 5)));
  return { halfWidth: aspect, halfHeight: 1, depth };
}

/** The time fraction (0 front, 1 back) of latent slab k: the middle of the pixel frames it decodes to. */
export function slabTimeFraction(slab: number, frames: number): number {
  if (frames <= 1 || slab <= 0) return 0;
  const middle = 8 * slab - 3.5;
  return Math.min(1, Math.max(0, middle / (frames - 1)));
}

export interface PointGrid {
  readonly width: number;
  readonly height: number;
  readonly latentFrames: number;
}

export interface PointLayout {
  readonly grid: PointGrid;
  /** The stage-1 grid the upsampler split, or null when there is no split. */
  readonly parent: { readonly width: number; readonly height: number; readonly factor: number } | null;
  readonly count: number;
  /** Points visible before the split: one per parent cell. */
  readonly parentCount: number;
  /**
   * Per point: x, y (-1..1), t (0..1), parent x, parent y, child index, seed, slab 0 (0/1).
   * x, y and the parent's x, y are resting places: the cell's centre set off by
   * the point's fixed sub-cell jitter (`restJitter`, a depiction against moiré).
   */
  readonly attributes: Float32Array;
  readonly stride: 8;
}

export function buildPointLayout(grid: PointGrid, frames: number, parent: PointLayout["parent"]): PointLayout {
  const { width, height, latentFrames } = grid;
  const count = width * height * latentFrames;
  const attributes = new Float32Array(count * 8);
  const factor = parent?.factor ?? 1;
  let index = 0;
  for (let k = 0; k < latentFrames; k += 1) {
    const t = slabTimeFraction(k, frames);
    for (let j = 0; j < height; j += 1) {
      for (let i = 0; i < width; i += 1) {
        const seed = ((index * 2654435761) >>> 0) / 4294967296;
        const [jx, jy] = restJitter(seed * 1000);
        const x = ((i + 0.5 + jx) / width) * 2 - 1;
        const y = 1 - ((j + 0.5 + jy) / height) * 2;
        let px = x;
        let py = y;
        let child = 0;
        if (parent) {
          const pi = Math.min(parent.width - 1, Math.floor(i / factor));
          const pj = Math.min(parent.height - 1, Math.floor(j / factor));
          px = ((pi + 0.5 + jx) / parent.width) * 2 - 1;
          py = 1 - ((pj + 0.5 + jy) / parent.height) * 2;
          child = (i % factor) + (j % factor) * factor;
        }
        const base = index * 8;
        attributes[base] = x;
        attributes[base + 1] = y;
        attributes[base + 2] = t;
        attributes[base + 3] = px;
        attributes[base + 4] = py;
        attributes[base + 5] = child;
        attributes[base + 6] = seed;
        attributes[base + 7] = k === 0 ? 1 : 0;
        index += 1;
      }
    }
  }
  const parentCount = parent ? parent.width * parent.height * latentFrames : count;
  return { grid, parent, count, parentCount, attributes, stride: 8 };
}

/** One RGB per point, in the layout's order, from a lattice of the same grid; null when the grids differ. */
export function pointColors(layout: PointLayout, lattice: { readonly data: Uint8Array; readonly gridWidth: number; readonly gridHeight: number; readonly latentFrames: number } | null): Uint8Array | null {
  if (!lattice) return null;
  const { width, height, latentFrames } = layout.grid;
  if (lattice.gridWidth !== width || lattice.gridHeight !== height || lattice.latentFrames !== latentFrames) return null;
  return lattice.data;
}

/*
 * A point's size and brightness as fractions of its latent cell: small and dim
 * while the noise spreads them into overlapping light, fuller and brighter as
 * they settle into a grid that no longer overlaps, so the take's own colours
 * read when they arrive.
 *
 * THE LIGHT IS CONSERVED ACROSS THE SPLIT. A point's cell already shrinks with
 * the grid (the upsampler's 2x2 split halves it each way, so four points of a
 * quarter the area replace one), which keeps the cloud's total light the same
 * by itself. The crowding that DOES pile light up is depth: how many latent
 * slabs lie behind one another, which the split does not change. So the
 * dimming follows the slab count, never the point count (review, 2026-09-27:
 * dimming by the point count as well made stage 2's re-noise to 0.85 read as
 * the picture fading out, the cloud falling from its brightest to its
 * dimmest where the story rises). `pointEnergy` is the check.
 */
export const POINT_LIGHT_REFERENCE_SLABS = 16;

/** The cloud a renderer draws: its grid (how many slabs deep) and its point count. */
export interface PointCloud {
  readonly grid: PointGrid;
  readonly count: number;
}

export function pointLight(noise: number, cloud: PointCloud): { cellFraction: number; intensity: number } {
  const spread = Math.min(1, Math.max(0, noise * 1.5));
  const crowd = Math.min(1, Math.sqrt(POINT_LIGHT_REFERENCE_SLABS / Math.max(1, cloud.grid.latentFrames)));
  return { cellFraction: 0.62 - 0.26 * spread, intensity: 0.95 - (0.95 - Math.max(0.32, 0.58 * crowd)) * spread };
}

/**
 * The light a cloud gives off, in arbitrary units: points x intensity x the
 * area of each point's sprite (its cell fraction of a cell `cellWorld` across),
 * through the same `pointLight` both renderers call. The shader's falloff and
 * its floor for sub-pixel points are the same for every point, so they cancel
 * from any comparison of two clouds.
 */
export function pointEnergy(cloud: PointCloud, cellWorld: number, noise: number): number {
  const light = pointLight(noise, cloud);
  return cloud.count * light.intensity * (light.cellFraction * cellWorld) ** 2;
}

/**
 * A point's resting place is its cell's centre, and a regular lattice seen
 * through sixteen slabs in perspective beats against itself: interference
 * fringes (moiré) that come from aliasing, not the take. Each point is set
 * off its centre by a fixed, per-point amount up to this share of its cell
 * each way. A depiction (the latent has no sub-cell position); it breaks the
 * fringes and never moves a point out of its own cell.
 */
export const POINT_REST_JITTER = 0.36;

export function restJitter(seed: number): readonly [number, number] {
  const a = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  const b = Math.sin(seed * 39.3468 + 11.135) * 24634.6345;
  return [((a - Math.floor(a)) - 0.5) * 2 * POINT_REST_JITTER, ((b - Math.floor(b)) - 0.5) * 2 * POINT_REST_JITTER];
}

/* ---------------- matrices ---------------- */

export function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

function subtract(a: Vec3, b: Vec3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function normalize(v: readonly number[]): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function cross(a: readonly number[], b: readonly number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function lookAt(eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Mat4 {
  const z = normalize(subtract(eye, target));
  const x = normalize(cross(up, z));
  const y = cross(z, x);
  const out = new Float32Array(16);
  out[0] = x[0]; out[4] = x[1]; out[8] = x[2];
  out[1] = y[0]; out[5] = y[1]; out[9] = y[2];
  out[2] = z[0]; out[6] = z[1]; out[10] = z[2];
  out[12] = -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]);
  out[13] = -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]);
  out[14] = -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]);
  out[15] = 1;
  return out;
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/** Project a world point to pixels; null behind the camera. */
export function project(matrix: Mat4, point: Vec3, width: number, height: number): { x: number; y: number; w: number } | null {
  const [px, py, pz] = point;
  const cx = matrix[0] * px + matrix[4] * py + matrix[8] * pz + matrix[12];
  const cy = matrix[1] * px + matrix[5] * py + matrix[9] * pz + matrix[13];
  const cw = matrix[3] * px + matrix[7] * py + matrix[11] * pz + matrix[15];
  if (cw <= 1e-4) return null;
  return { x: ((cx / cw) * 0.5 + 0.5) * width, y: (1 - ((cy / cw) * 0.5 + 0.5)) * height, w: cw };
}

/* ---------------- the camera ---------------- */

export type StageView = "develop" | "film" | "block";

export interface StageOrbit {
  readonly yaw: number;
  readonly pitch: number;
  /** Multiplies the fitted distance. */
  readonly zoom: number;
}

export const DEFAULT_BLOCK_ORBIT: StageOrbit = Object.freeze({ yaw: 0.62, pitch: 0.34, zoom: 1 });

function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export interface StageCamera {
  readonly eye: Vec3;
  readonly target: Vec3;
  readonly viewProjection: Mat4;
}

function orbitEye(target: Vec3, yaw: number, pitch: number, distance: number): Vec3 {
  return [
    target[0] + distance * Math.sin(yaw) * Math.cos(pitch),
    target[1] + distance * Math.sin(pitch),
    target[2] + distance * Math.cos(yaw) * Math.cos(pitch),
  ];
}

/** How far the camera stands to see the whole block, or the front face edge to edge. */
export function fitDistances(block: StageBlock, viewportAspect: number): { orbit: number; face: number } {
  const tanHalf = Math.tan(STAGE_FOV_Y / 2);
  const radius = Math.hypot(block.halfWidth, block.halfHeight, block.depth / 2);
  /* The bounding sphere is conservative for a box seen from three-quarters: 0.84 of it still keeps every corner in frame. */
  const orbit = (radius / Math.sin(STAGE_FOV_Y / 2)) * Math.max(1, 1.1 / Math.max(0.6, viewportAspect)) * 0.84;
  const face = Math.max(block.halfHeight / tanHalf, block.halfWidth / (tanHalf * Math.max(0.2, viewportAspect)));
  return { orbit, face };
}

export interface StageCameraInput {
  readonly view: StageView;
  readonly regime: "make" | "play";
  /** 0..1 of the save beat (the block folding into the film). */
  readonly fold: number;
  /** Seconds of the SHOWN clock (compute ms over the compression): drives the depiction's slow drift. */
  readonly displaySec: number;
  /** Time fraction of the front cut (the film's frame in PLAY). */
  readonly frontT: number;
  readonly orbit: StageOrbit;
  readonly reducedMotion: boolean;
}

/*
 * THE FILM POSE: where Develop lands. The block turned a little, so the film
 * plays on its front face while the take's time runs back into the page along
 * its top and side (the slits). Film is the same film face-on, flat; Block is
 * the viewer's own orbit. The three views differ in MAKE and in PLAY (review,
 * 2026-09-27: in PLAY, Develop and Film drew byte-identical frames).
 */
export const FILM_POSE = Object.freeze({ yaw: 0.55, pitch: 0.3, distance: 1.55 });

export function stageCamera(block: StageBlock, viewportAspect: number, input: StageCameraInput): StageCamera {
  const fit = fitDistances(block, viewportAspect);
  const frontZ = block.depth / 2 - input.frontT * block.depth;
  const faceTarget: Vec3 = [0, 0, frontZ];
  const faceEye: Vec3 = [0, 0, frontZ + fit.face * 1.005];
  let eye: Vec3;
  let target: Vec3;
  if (input.view === "block") {
    target = [0, 0, 0];
    eye = orbitEye(target, input.orbit.yaw, input.orbit.pitch, fit.orbit * input.orbit.zoom);
  } else if (input.view === "film") {
    /* Film: face-on in both regimes, the front face edge to edge. */
    target = faceTarget;
    eye = faceEye;
  } else if (input.regime === "play") {
    /* Develop in PLAY: the film pose, held still (a paused clock is a still picture; a loop never jumps). */
    target = faceTarget;
    eye = orbitEye(faceTarget, FILM_POSE.yaw, FILM_POSE.pitch, fit.face * FILM_POSE.distance);
  } else {
    /* Develop in MAKE: a slow drift around the block (a depiction), easing into the film pose as the save folds it into the film. */
    const drift = input.reducedMotion ? 0 : Math.sin(input.displaySec * 0.11) * 0.22;
    const yaw = 0.6 + drift;
    const pitch = 0.3 + (input.reducedMotion ? 0 : Math.sin(input.displaySec * 0.07) * 0.05);
    const orbitTarget: Vec3 = [0, 0, 0];
    const f = smoothstep(input.fold);
    target = [orbitTarget[0] + (faceTarget[0] - orbitTarget[0]) * f, orbitTarget[1] + (faceTarget[1] - orbitTarget[1]) * f, orbitTarget[2] + (faceTarget[2] - orbitTarget[2]) * f];
    const yawNow = yaw + (FILM_POSE.yaw - yaw) * f;
    const pitchNow = pitch + (FILM_POSE.pitch - pitch) * f;
    const distance = fit.orbit + (fit.face * FILM_POSE.distance - fit.orbit) * f;
    eye = orbitEye(target, yawNow, pitchNow, distance);
  }
  const view = lookAt(eye, target);
  const projection = perspective(STAGE_FOV_Y, viewportAspect, 0.05, 200);
  return { eye, target, viewProjection: multiply(projection, view) };
}

/* ---------------- what each layer shows at a moment ---------------- */

export interface StageLook {
  /** 0..1 opacity of the points (the latent). */
  readonly pointAlpha: number;
  /** 0..1 opacity of the solid block's faces (the decoded take). */
  readonly faceAlpha: number;
  /** Jitter amplitude, 0..1 (σ where recorded). */
  readonly noise: number;
  readonly slab0Mask: number | null;
  readonly split: number;
  /** 0..1 mix from the MAKE violet to the take's own colours. */
  readonly settle: number;
  /** Glow strength: the depiction glows; the settled colours and the film never do. */
  readonly bloom: number;
  /**
   * 0..1 from additive light to alpha-over as decode settles: noisy points
   * add up into light (a depiction), settled points cover one another front
   * to back, so a dark cell occludes and a bright one does not sum to white,
   * and what shows is each latent group's measured mean.
   */
  readonly over: number;
  /** Front cut, 0..1 of the take's time. */
  readonly frontT: number;
  /** The live video paints the front face. */
  readonly videoFront: boolean;
}

export function stageLook(state: DevelopState | null, regime: "make" | "play", playFrac: number): StageLook {
  if (regime === "play" || !state) {
    return { pointAlpha: 0, faceAlpha: 1, noise: 0, slab0Mask: null, split: 1, settle: 1, bloom: 0, over: 1, frontT: Math.min(1, Math.max(0, playFrac)), videoFront: true };
  }
  /* During setup the latent exists but is not yet noised: drawn faint. */
  const setupDim = state.beat?.id === "setup" ? 0.35 : 1;
  const fold = state.fold;
  return {
    pointAlpha: setupDim * (1 - smoothstep(fold)),
    faceAlpha: smoothstep(fold),
    noise: state.noise,
    slab0Mask: state.slab0Mask,
    split: state.split,
    settle: state.settle,
    bloom: (1 - smoothstep(fold)) * (1 - smoothstep(state.settle)),
    over: smoothstep(state.settle),
    frontT: 0,
    videoFront: false,
  };
}
