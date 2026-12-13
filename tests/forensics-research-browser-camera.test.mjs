import test from "node:test";
import assert from "node:assert/strict";
import binding from "../lib/forensics/research-scenes/lego-30k.json" with { type: "json" };
import { browserCameraWorld, browserCameraProjection, browserViewportCalibration, browserProjectWorld, browserWorldToResearch } from "../lib/forensics/research-browser-camera.ts";

const close = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const transform = (m, p) => [0, 1, 2, 3].map(i => m[4 * i] * p[0] + m[4 * i + 1] * p[1] + m[4 * i + 2] * p[2] + m[4 * i + 3] * p[3]);

test("all 400 retained cameras keep their optical center and positive handedness across the OpenCV/OpenGL boundary", () => {
  assert.equal(binding.cameras.length, 400);
  for (const c of binding.cameras) {
    const world = browserCameraWorld(c), m = c.w2c;
    const center = transform(m, [world[3], world[7], world[11], 1]);
    center.slice(0, 3).forEach(v => close(v, 0, 1e-5));
    for (const sample of [[.1, .2, -2, 1], [-.1, -.2, -1, 1]]) {
      const cv = transform(m, transform(world, sample));
      [sample[0], -sample[1], -sample[2], 1].forEach((v, i) => close(cv[i], v, 1e-5));
    }
    const roundTrip = browserWorldToResearch(m.map((n, i) => i >= 4 && i < 12 ? -n : n));
    roundTrip.forEach((n, i) => close(n, m[i]));
  }
});

test("browser projection preserves calibrated pixel coordinates, principal point and skew", () => {
  const K = [700, 3, 370, 2, 710, 290, 0, 0, 1], W = 800, H = 600;
  const P = browserCameraProjection(K, W, H);
  for (const [x, y, z] of [[.1, .2, 2], [-.2, -.1, 3]]) {
    const clip = transform(P, [x, -y, -z, 1]);
    close((clip[0] / clip[3] + 1) * W / 2, (K[0] * x + K[1] * y) / z + K[2]);
    close((1 - clip[1] / clip[3]) * H / 2, (K[3] * x + K[4] * y) / z + K[5]);
  }
});

test("resize uses uniform pixel scaling and rejects behind or offscreen metadata", () => {
  const c = { width: 800, height: 800, K: [1000, 0, 400, 0, 1000, 400, 0, 0, 1], w2c: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
  const wide = browserViewportCalibration(c, 1600, 900);
  close(wide[0], 1125); close(wide[4], 1125); close(wide[2], 800); close(wide[5], 450);
  assert.deepEqual(browserProjectWorld([0, 0, 2], c), [400, 400]);
  assert.equal(browserProjectWorld([0, 0, -2], c), null);
  assert.equal(browserProjectWorld([10, 0, 2], c), null);
  assert.throws(() => browserCameraProjection(wide, 1600, 900, 0, 10));
});
