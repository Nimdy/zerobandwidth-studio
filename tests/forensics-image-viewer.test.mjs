import test from "node:test";
import assert from "node:assert/strict";
import { actualSizeView, fitView, isOrientation, orientationMatrix, orientedSize, pixelAt, rawPoint, zoomAbout } from "@/components/rnd/forensics/image-viewer-geometry";

const apply = ([a, b, c, d, e, f], x, y) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
const W = 4032, H = 3024; // An ordinary 12 MP phone raster.

test("every EXIF orientation places the stored raster exactly inside its displayed box and inverts to the same native point", () => {
  for (let o = 1; o <= 8; o++) {
    const box = orientedSize(W, H, o), m = orientationMatrix(W, H, o);
    assert.deepEqual(box, o >= 5 ? { width: H, height: W } : { width: W, height: H });
    for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H], [1234.5, 567.25], [W - 0.5, 0.5]]) {
      const shown = apply(m, x, y);
      assert.ok(shown.x >= 0 && shown.x <= box.width && shown.y >= 0 && shown.y <= box.height, `orientation ${o} keeps (${x},${y}) in the box`);
      assert.deepEqual(rawPoint(shown.x, shown.y, W, H, o), { x, y }, `orientation ${o} inverts exactly`);
    }
  }
  // Orientation 6 (rotate 90° clockwise): the stored top-left pixel is displayed at the top-right.
  assert.deepEqual(apply(orientationMatrix(W, H, 6), 0, 0), { x: H, y: 0 });
  assert.deepEqual(pixelAt(...Object.values(rawPoint(H - 0.5, 0.5, W, H, 6)), W, H), { x: 0, y: 0 });
});

test("the cursor names the containing native pixel and nothing outside the raster", () => {
  assert.deepEqual(pixelAt(0, 0, W, H), { x: 0, y: 0 });
  assert.deepEqual(pixelAt(W - 0.001, H - 0.001, W, H), { x: W - 1, y: H - 1 });
  for (const [x, y] of [[-0.01, 3], [3, -0.01], [W, 3], [3, H], [NaN, 1]]) assert.equal(pixelAt(x, y, W, H), null);
  assert.equal(isOrientation(6), true);
  for (const value of [0, 9, 6.5, "6", null]) assert.equal(isOrientation(value), false);
});

test("fit never enlarges past 1:1, zoom keeps the point under the cursor fixed, and 1:1 is actual size", () => {
  const fit = fitView(W, H, 1200, 700);
  assert.ok(fit.scale < 1); assert.ok(Math.abs(W * fit.scale - 1200) < 1e-9 || Math.abs(H * fit.scale - 700) < 1e-9, "one axis exactly fills the viewport");
  assert.equal(fitView(64, 48, 1200, 700).scale, 1, "a small image is not upscaled to fit");
  const zoomed = zoomAbout(fit, fit.scale * 8, 300, 200);
  const before = { x: (300 - fit.x) / fit.scale, y: (200 - fit.y) / fit.scale }, after = { x: (300 - zoomed.x) / zoomed.scale, y: (200 - zoomed.y) / zoomed.scale };
  assert.ok(Math.abs(before.x - after.x) < 1e-6 && Math.abs(before.y - after.y) < 1e-6);
  assert.equal(zoomAbout(fit, 1e9, 0, 0).scale, 32, "zoom is bounded");
  assert.deepEqual(actualSizeView(100, 50, 300, 150), { scale: 1, x: 100, y: 50 });
});
