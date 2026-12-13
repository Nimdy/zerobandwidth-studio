import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * EVERY EXPORT CAME OUT PILLARBOXED, and the cause was a rounding grid.
 *
 * The product renders one canvas, 1920x1088, because 1080 is not reachable on
 * the /32 grid (1080/32 = 33.75). Delivery is 1920x1080. Those are different
 * ratios -- 1.7647 against 1.7778 -- so the stitch's
 * `force_original_aspect_ratio=decrease` fitted the frame INSIDE the canvas and
 * padded it. Measured on a real export before the fix: the leftmost 6 and
 * rightmost 8 columns were black (2-16 of a possible 765) while column 6 read
 * 722, and the picture had been shrunk to ~1906 wide to make room for bars
 * nobody asked for. After: column 0 reads 714 and the right edge 430+.
 *
 * Padding is still right for a REAL aspect difference, and that is the half
 * this pins hardest -- a portrait clip in a 16:9 delivery must letterbox, not be
 * cropped to pieces.
 */
const { fitFilter } = await import("@/lib/comfy/ffmpeg");

const DELIVERY = { w: 1920, h: 1080 };

test("the product's own canvas is COVERED, not pillarboxed", () => {
  /* 1920x1088 is the only thing this product renders. */
  const filter = fitFilter({ width: 1920, height: 1088 }, DELIVERY);
  assert.match(filter, /force_original_aspect_ratio=increase/);
  assert.match(filter, /crop=1920:1080/);
  assert.doesNotMatch(filter, /pad=/, "the quantisation residual must not become black bars");
});

test("a genuinely different aspect is still LETTERBOXED", () => {
  /*
   * The half that must not regress. Cropping a portrait clip into a landscape
   * delivery would throw away most of the picture, which is far worse than a
   * bar -- and the two unshipped canvases in ASPECTS are exactly these shapes.
   */
  for (const source of [
    { width: 1088, height: 1920, why: "portrait" },
    { width: 1440, height: 1440, why: "square" },
    { width: 1920, height: 1440, why: "4:3" },
  ]) {
    const filter = fitFilter(source, DELIVERY);
    assert.match(filter, /force_original_aspect_ratio=decrease/, source.why);
    assert.match(filter, /pad=1920:1080/, source.why);
    assert.doesNotMatch(filter, /crop=/, `${source.why} must not be cropped`);
  }
});

test("an unreadable probe falls back to letterboxing, which is the safe half", () => {
  /*
   * `probeStitchSource` returns 0x0 when the banner cannot be parsed. Covering
   * on a guess could crop a portrait clip to ribbons; a bar is recoverable and
   * visible. So an unknown size takes the conservative branch.
   */
  const filter = fitFilter({ width: 0, height: 0 }, DELIVERY);
  assert.match(filter, /pad=1920:1080/);
  assert.doesNotMatch(filter, /crop=/);
});

test("the threshold sits above the quantisation residual and below any real difference", () => {
  /*
   * 1088 vs 1080 is 0.74%, and 1088 is the only near-16:9 canvas this product
   * renders. The nearest REAL difference is 16:9 against 4:3 at 33%.
   *
   * My first version of this asserted that 1920x1056 -- one /32 step further
   * down -- should also cover. It is 2.3% off and pads, and correcting the
   * TEST was right rather than widening the threshold: 1056 is not a canvas
   * anything here produces, and a wider band starts covering shapes that ought
   * to letterbox. The rule only has to be generous enough for the rounding this
   * product actually does.
   */
  assert.match(fitFilter({ width: 1920, height: 1088 }, DELIVERY), /crop=/,
    "the shipped canvas covers");
  assert.match(fitFilter({ width: 1920, height: 1072 }, DELIVERY), /crop=/,
    "and so does a canvas the same distance the other side of delivery");

  for (const height of [1056, 1280, 1440]) {
    assert.match(
      fitFilter({ width: 1920, height }, DELIVERY), /pad=/,
      `1920x${height} is a different shape and must letterbox rather than crop`,
    );
  }
});

test("every branch sets SAR, so a player cannot re-stretch the result", () => {
  for (const source of [{ width: 1920, height: 1088 }, { width: 1088, height: 1920 }]) {
    assert.match(fitFilter(source, DELIVERY), /setsar=1/);
  }
});
