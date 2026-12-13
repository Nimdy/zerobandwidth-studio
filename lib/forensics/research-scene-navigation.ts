/** Browser-safe camera mathematics and bounded latest-request coordination.
 * This module never allocates GPU work; the canonical server owns admission. */
import type { ResearchCameraPose, ResearchNavigation } from "./research-scene-types";
export type { ResearchNavigation } from "./research-scene-types";
export type ResearchVec3 = readonly [number, number, number];
export type ResearchRenderCamera = ResearchCameraPose;
export interface ResearchNavigationLimits { readonly yaw: number; readonly pitch: number; readonly roll: number; readonly pan: number; readonly zoomMin: number; readonly zoomMax: number }
export const RESEARCH_NAVIGATION_LIMITS: ResearchNavigationLimits = Object.freeze({ yaw: Math.PI, pitch: Math.PI / 2 - 0.05, roll: Math.PI, pan: 1.5, zoomMin: 0.5, zoomMax: 2 });
export const DEFAULT_RESEARCH_NAVIGATION: ResearchNavigation = Object.freeze({ yaw: 0, pitch: 0, roll: 0, panX: 0, panY: 0, zoom: 1 });
export const RESEARCH_RENDER_SIZE = 512;
export const RESEARCH_NAVIGATION_DEBOUNCE_MS = 400;

const dot = (a: ResearchVec3, b: ResearchVec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: ResearchVec3, b: ResearchVec3): ResearchVec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: ResearchVec3, n: number): ResearchVec3 => [a[0] * n, a[1] * n, a[2] * n];
const cross = (a: ResearchVec3, b: ResearchVec3): ResearchVec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
const canonicalZero = (n: number) => n === 0 ? 0 : n;

export function validateResearchNavigation(value: unknown, limits: ResearchNavigationLimits = RESEARCH_NAVIGATION_LIMITS): ResearchNavigation {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Navigation must be an object.");
  const row = value as Record<string, unknown>, keys = ["yaw", "pitch", "roll", "panX", "panY", "zoom"];
  if (Object.keys(row).sort().join(",") !== [...keys].sort().join(",") || keys.some(key => typeof row[key] !== "number" || !Number.isFinite(row[key]) || Object.is(row[key], -0))) throw new Error("Navigation contains missing, unknown or non-canonical numeric values.");
  const navigation = value as ResearchNavigation;
  if (Math.abs(navigation.yaw) > limits.yaw || Math.abs(navigation.pitch) > limits.pitch || Math.abs(navigation.roll) > limits.roll || Math.hypot(navigation.panX, navigation.panY) > limits.pan + 1e-12 || navigation.zoom < limits.zoomMin || navigation.zoom > limits.zoomMax) throw new Error("Navigation exceeds the research scene limits.");
  return { ...navigation };
}

export function boundedResearchNavigation(value: ResearchNavigation, limits: ResearchNavigationLimits = RESEARCH_NAVIGATION_LIMITS): ResearchNavigation {
  const panLength = Math.hypot(value.panX, value.panY), panScale = panLength > limits.pan ? limits.pan / panLength : 1;
  return validateResearchNavigation({ yaw: canonicalZero(clamp(value.yaw, -limits.yaw, limits.yaw)), pitch: canonicalZero(clamp(value.pitch, -limits.pitch, limits.pitch)), roll: canonicalZero(clamp(value.roll, -limits.roll, limits.roll)), panX: canonicalZero(value.panX * panScale), panY: canonicalZero(value.panY * panScale), zoom: clamp(value.zoom, limits.zoomMin, limits.zoomMax) }, limits);
}

/** Rodrigues rotation. Camera axes are OpenCV x-right, y-down, z-forward. */
function rotate(point: ResearchVec3, axis: ResearchVec3, angle: number): ResearchVec3 {
  if (!angle) return point;
  const norm = Math.hypot(...axis), unit = scale(axis, 1 / norm), c = Math.cos(angle), s = Math.sin(angle);
  return add(add(scale(point, c), scale(cross(unit, point), s)), scale(unit, dot(unit, point) * (1 - c)));
}

export function researchCameraCenter(camera: ResearchRenderCamera): ResearchVec3 {
  const m = camera.w2c, t: ResearchVec3 = [m[3], m[7], m[11]];
  return [0, 1, 2].map(axis => -(m[axis] * t[0] + m[4 + axis] * t[1] + m[8 + axis] * t[2])) as unknown as ResearchVec3;
}

/** Zero offsets preserve the supplied source pose. Orbit rotates both its axes
 * and center around a declared scene pivot; pan uses its current image axes.
 * Zoom is a bounded dolly, never a silent change of camera calibration. */
export function researchNavigationCamera(source: ResearchRenderCamera, navigation: ResearchNavigation, pivot: ResearchVec3, width = RESEARCH_RENDER_SIZE, height = RESEARCH_RENDER_SIZE): ResearchRenderCamera {
  const n = validateResearchNavigation(navigation);
  if (!source || source.K.length !== 9 || source.w2c.length !== 16 || [...source.K, ...source.w2c, ...pivot].some(value => !Number.isFinite(value)) || source.width <= 0 || source.height <= 0 || source.K[0] <= 0 || source.K[4] <= 0 || source.K[6] !== 0 || source.K[7] !== 0 || source.K[8] !== 1 || source.w2c.slice(12).join(",") !== "0,0,0,1") throw new Error("Source camera calibration is invalid.");
  const sourceAxes = [0, 1, 2].map(i => source.w2c.slice(i * 4, i * 4 + 3) as unknown as ResearchVec3);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.abs(dot(sourceAxes[i], sourceAxes[j]) - Number(i === j)) > 1e-5) throw new Error("Source camera rotation is not orthonormal.");
  if (Math.abs(dot(sourceAxes[0], cross(sourceAxes[1], sourceAxes[2])) - 1) > 1e-5) throw new Error("Source camera rotation changes handedness.");
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 64 || height < 64 || width > 800 || height > 800) throw new Error("Research render dimensions exceed their limits.");
  const sx = width / source.width, sy = height / source.height;
  const K = source.K.map((value, i) => canonicalZero(value * (i < 3 ? sx : i < 6 ? sy : 1)));
  if (n.yaw === 0 && n.pitch === 0 && n.roll === 0 && n.panX === 0 && n.panY === 0 && n.zoom === 1) return { width, height, K, w2c: source.w2c.map(canonicalZero) };
  const axes = sourceAxes;
  const up: ResearchVec3 = [0, 0, 1];
  const yawRight = rotate(axes[0], up, n.yaw), pitchedForward = rotate(rotate(axes[2], up, n.yaw), yawRight, n.pitch);
  const transform = (point: ResearchVec3) => rotate(rotate(rotate(point, up, n.yaw), yawRight, n.pitch), pitchedForward, n.roll);
  const rows = axes.map(transform), center = researchCameraCenter(source), relative = add(center, scale(pivot, -1));
  const moved = add(add(add(pivot, scale(transform(relative), 1 / n.zoom)), scale(rows[0], n.panX)), scale(rows[1], -n.panY));
  const w2c = [...rows[0], -dot(rows[0], moved), ...rows[1], -dot(rows[1], moved), ...rows[2], -dot(rows[2], moved), 0, 0, 0, 1].map(canonicalZero);
  return { width, height, K, w2c };
}

/** Server-call spelling: input calibration is always the fixed source camera. */
export function researchCameraPose(source: ResearchRenderCamera, navigation: ResearchNavigation, width: number, height: number, center: ResearchVec3): ResearchRenderCamera {
  return researchNavigationCamera(source, navigation, center, width, height);
}

/** Perspective projection used solely for source-camera frustum overlays. */
export function projectResearchPoint(point: ResearchVec3, camera: ResearchRenderCamera): readonly [number, number] | null {
  const m = camera.w2c, cameraPoint = [0, 1, 2].map(i => m[i * 4] * point[0] + m[i * 4 + 1] * point[1] + m[i * 4 + 2] * point[2] + m[i * 4 + 3]);
  if (cameraPoint[2] <= 0.01 || cameraPoint.some(value => !Number.isFinite(value))) return null;
  const x = (camera.K[0] * cameraPoint[0] + camera.K[1] * cameraPoint[1]) / cameraPoint[2] + camera.K[2];
  const y = (camera.K[3] * cameraPoint[0] + camera.K[4] * cameraPoint[1]) / cameraPoint[2] + camera.K[5];
  return [x, y];
}

export function researchCameraFrustum(camera: ResearchRenderCamera, depth = 0.15): readonly ResearchVec3[] {
  const m = camera.w2c, center = researchCameraCenter(camera);
  return [[0, 0], [camera.width, 0], [camera.width, camera.height], [0, camera.height]].map(([x, y]) => {
    const local: ResearchVec3 = [(x - camera.K[2]) / camera.K[0] * depth, (y - camera.K[5]) / camera.K[4] * depth, depth];
    return add(center, [m[0] * local[0] + m[4] * local[1] + m[8] * local[2], m[1] * local[0] + m[5] * local[1] + m[9] * local[2], m[2] * local[0] + m[6] * local[1] + m[10] * local[2]]);
  });
}

/** One in-flight operation, one replaceable pending request, no stale publish.
 * A superseded request is allowed to settle before its successor starts: aborting
 * a browser fetch alone would not prove the governed GPU child had stopped. */
export class ResearchRenderCoordinator<Request, Result> {
  private version = 0;
  private pending: { version: number; request: Request } | null = null;
  private active = false;
  private ready = false;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly execute: (request: Request, version: number) => Promise<Result>;
  private readonly publish: (result: Result, request: Request) => void;
  private readonly failure: (error: unknown) => void;
  private readonly delayMs: number;
  constructor(execute: (request: Request, version: number) => Promise<Result>, publish: (result: Result, request: Request) => void, failure: (error: unknown) => void, delayMs = RESEARCH_NAVIGATION_DEBOUNCE_MS) {
    this.execute = execute; this.publish = publish; this.failure = failure; this.delayMs = delayMs;
  }
  request(request: Request): number {
    if (this.disposed) throw new Error("Render session is closed.");
    const version = ++this.version;
    this.pending = { version, request }; this.ready = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.ready = true; void this.drain(); }, this.delayMs);
    return version;
  }
  private async drain(): Promise<void> {
    if (this.disposed || this.active || !this.ready || !this.pending) return;
    const next = this.pending; this.pending = null; this.active = true;
    try { const result = await this.execute(next.request, next.version); if (!this.disposed && next.version === this.version) this.publish(result, next.request); }
    catch (error) {
      // An admission/renderer failure stops the pending chain, including when a
      // newer camera was requested. It must not automatically retry a refusal.
      this.pending = null; this.ready = false;
      if (this.timer !== null) clearTimeout(this.timer); this.timer = null;
      if (!this.disposed) this.failure(error);
    }
    finally { this.active = false; if (!this.disposed && this.pending && this.ready) void this.drain(); }
  }
  /** Invalidates pending/results, without pretending an active server job ended. */
  dispose(): void { this.disposed = true; this.version++; this.pending = null; if (this.timer !== null) clearTimeout(this.timer); this.timer = null; }
}
