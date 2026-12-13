import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The arrow maths, tested without rendering anything.
 *
 * Extracted from the overlay component precisely so it could be tested: a
 * `.tsx` cannot be imported by this suite, and geometry that is only exercised
 * by eye is geometry nobody checks.
 */
const G = await import("@/lib/projects/storyboard-arrow-geometry");
const T = await import("@/lib/projects/storyboard-board-types");

test("the viewBox is the panel's real raster, so arrowheads stay square", () => {
  /*
   * A square viewBox with preserveAspectRatio="none" -- what pose-overlay uses
   * for a skeleton -- would stretch a head by this panel's 1.35 ratio and it
   * would stop reading as a triangle.
   */
  assert.equal(G.STORYBOARD_ARROW_VIEWBOX, `0 0 ${T.STORYBOARD_PANEL_WIDTH} ${T.STORYBOARD_PANEL_HEIGHT}`);
});

test("normalised coordinates map onto the raster", () => {
  const geometry = G.storyboardArrowGeometry({ from: { x: 0, y: 0 }, to: { x: 1, y: 1 } });
  assert.ok(geometry);
  assert.equal(geometry.x1, 0);
  assert.equal(geometry.y1, 0);
  // The shaft stops at the head's base, so it must fall short of the tip.
  assert.ok(geometry.x2 < T.STORYBOARD_PANEL_WIDTH);
  assert.ok(geometry.y2 < T.STORYBOARD_PANEL_HEIGHT);
});

test("a zero-length arrow returns null, matching the server rather than drawing nothing", () => {
  // The contract refuses a zero-length arrow because "it would draw nothing".
  // Returning null here means the overlay never renders one either.
  assert.equal(G.storyboardArrowGeometry({ from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.5 } }), null);
});

test("coordinates are clamped into the frame", () => {
  /*
   * A pointer capture keeps delivering events after the pointer leaves the
   * element, so a drag that runs off the edge must LAND on the edge rather than
   * produce a value the server refuses.
   */
  assert.equal(G.clampNormalised(-3), 0);
  assert.equal(G.clampNormalised(4), 1);
  assert.equal(G.clampNormalised(Number.NaN), 0);
  assert.deepEqual(G.clampPoint({ x: -1, y: 2 }), { x: 0, y: 1 });

  const geometry = G.storyboardArrowGeometry({ from: { x: -5, y: 0.5 }, to: { x: 9, y: 0.5 } });
  assert.ok(geometry);
  assert.equal(geometry.x1, 0, "an off-frame start clamps to the edge");
});

test("a short arrow gets a proportionally shorter head, so micro-drift still has a shaft", () => {
  const long = G.storyboardArrowGeometry({ from: { x: 0.1, y: 0.5 }, to: { x: 0.9, y: 0.5 } });
  const short = G.storyboardArrowGeometry({ from: { x: 0.5, y: 0.5 }, to: { x: 0.54, y: 0.5 } });
  assert.ok(long && short);
  const shaft = (g) => Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
  assert.ok(shaft(short) > 0, "a short arrow must still draw a shaft, not just a head");
  assert.ok(shaft(long) > shaft(short));
});

test("every derived camera arrow produces drawable geometry", () => {
  // The vocabulary and the maths must agree: a move that claims to draw arrows
  // and then produces none would render as a silently empty overlay.
  for (const move of T.STORYBOARD_CAMERA_MOVES) {
    for (const arrow of move.arrows) {
      const geometry = G.storyboardArrowGeometry(arrow);
      assert.ok(geometry, `${move.id} has an arrow that draws nothing`);
      assert.ok(geometry.length > 0);
      assert.equal(geometry.head.split(" ").length, 3, "a head is a triangle of three points");
    }
  }
});

test("the click threshold is smaller than every derived arrow", () => {
  /*
   * The editor discards a drag shorter than this as a click. If the threshold
   * were larger than a real move's arrow, that move would be undrawable by
   * hand -- a mismatch nothing else would catch.
   */
  for (const move of T.STORYBOARD_CAMERA_MOVES) {
    for (const arrow of move.arrows) {
      const geometry = G.storyboardArrowGeometry(arrow);
      assert.ok(
        geometry.length >= G.STORYBOARD_MIN_ARROW_LENGTH,
        `${move.id} derives an arrow shorter than the gesture threshold`,
      );
    }
  }
});
