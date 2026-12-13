/** Camera boundary for an interactive display, never an execution receipt.
 * World points stay in the retained research coordinate system. Only camera
 * Y/Z axes change between OpenCV and the OpenGL convention used by THREE. */
import type { ResearchCameraPose } from "./research-scene-types";

export type BrowserMatrix = readonly number[];

function checkedCamera(camera: ResearchCameraPose): void {
  if (!camera || camera.K.length !== 9 || camera.w2c.length !== 16 || !Number.isFinite(camera.width) || !Number.isFinite(camera.height)
    || camera.width <= 0 || camera.height <= 0 || [...camera.K, ...camera.w2c].some(n => !Number.isFinite(n))
    || camera.K[0] <= 0 || camera.K[4] <= 0 || camera.K[6] !== 0 || camera.K[7] !== 0 || camera.K[8] !== 1
    || camera.w2c.slice(12).join(",") !== "0,0,0,1") throw new Error("Invalid retained research camera.");
}

/** Row-major camera-to-world for THREE. No model/world rotation is applied. */
export function browserCameraWorld(camera: ResearchCameraPose): number[] {
  checkedCamera(camera);
  const m = camera.w2c, x = -(m[0] * m[3] + m[4] * m[7] + m[8] * m[11]);
  const y = -(m[1] * m[3] + m[5] * m[7] + m[9] * m[11]), z = -(m[2] * m[3] + m[6] * m[7] + m[10] * m[11]);
  return [m[0], -m[4], -m[8], x, m[1], -m[5], -m[9], y, m[2], -m[6], -m[10], z, 0, 0, 0, 1];
}

/** Convert a THREE row-major world-to-camera matrix back to OpenCV. */
export function browserWorldToResearch(view: BrowserMatrix): number[] {
  if (view.length !== 16 || view.some(n => !Number.isFinite(n))) throw new Error("Invalid interactive camera matrix.");
  return view.map((n, i) => (i >= 4 && i < 12 ? -n : n) || 0);
}

/** Uniform calibration scaling preserves the source image geometry. A wider
 * stage expands the horizontal field rather than stretching the LEGO model. */
export function browserViewportCalibration(camera: ResearchCameraPose, width: number, height: number): number[] {
  checkedCamera(camera);
  if (![width, height].every(n => Number.isFinite(n) && n > 0 && n <= 16384)) throw new Error("Invalid browser viewport.");
  const scale = Math.min(width / camera.width, height / camera.height), K = camera.K;
  return [K[0] * scale, K[1] * scale, K[2] * scale + (width - camera.width * scale) / 2,
    K[3] * scale, K[4] * scale, K[5] * scale + (height - camera.height * scale) / 2, 0, 0, 1];
}

/** OpenGL projection, row-major; includes skew and the supplied principal point. */
export function browserCameraProjection(K: readonly number[], width: number, height: number, near = .01, far = 1e10): number[] {
  if (K.length !== 9 || [...K, width, height, near, far].some(n => !Number.isFinite(n)) || width <= 0 || height <= 0 || near <= 0 || far <= near)
    throw new Error("Invalid browser projection.");
  return [2 * K[0] / width, -2 * K[1] / width, 1 - 2 * K[2] / width, 0,
    -2 * K[3] / height, 2 * K[4] / height, 2 * K[5] / height - 1, 0,
    0, 0, -(far + near) / (far - near), -2 * far * near / (far - near), 0, 0, -1, 0];
}

/** Screen-space metadata overlay guard. Behind/near/outside cameras stay absent. */
export function browserProjectWorld(point: readonly number[], camera: ResearchCameraPose): [number, number] | null {
  checkedCamera(camera);
  if (point.length !== 3 || point.some(n => !Number.isFinite(n))) return null;
  const m = camera.w2c, p = [0, 1, 2].map(i => m[4 * i] * point[0] + m[4 * i + 1] * point[1] + m[4 * i + 2] * point[2] + m[4 * i + 3]);
  if (p[2] <= .01) return null;
  const K = camera.K, x = (K[0] * p[0] + K[1] * p[1]) / p[2] + K[2], y = (K[3] * p[0] + K[4] * p[1]) / p[2] + K[5];
  return x >= 0 && y >= 0 && x <= camera.width && y <= camera.height ? [x, y] : null;
}
