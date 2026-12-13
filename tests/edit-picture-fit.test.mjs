/**
 * ONE FIT FOR THE PROGRAM CANVAS AND THE MASTER (2026-11-23).
 *
 * Every Film master from the cut was pillarboxed: the sequence render and the Program canvas both CONTAINED each
 * 1920x1088 LTX take in the 1920x1080 frame, so the picture was shrunk to ~1906 wide between 7 black columns, and
 * the two agreed with each other. `editPictureFit` is now the one owner both read, with the older stitch exporter's rule
 * (`fitFilter`, tests/export-fit.test.mjs): within 2% of the box's aspect the picture COVERS its box, centre-cropped;
 * any other shape, or an unknown size, is CONTAINED as before.
 *
 * The pixels are checked in tests/edit-sequence-render.test.mjs (the master) and tests/edit-sequence-playback-ui.test.mjs
 * (the canvas); this pins the rule's boundaries and that a contained picture's graph text is the one every earlier
 * master used, so a portrait placement, or a picture-in-picture box of another shape, renders the bytes it did. A
 * picture-in-picture box of the take's own shape covers, as the whole frame does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EDIT_COVER_ASPECT_TOLERANCE, editPictureFit } from "@/lib/projects/edit-sequence";
import { editPictureFitFilter } from "@/lib/projects/edit-sequence-render";

const FRAME = { x: 0, y: 0, width: 1920, height: 1080 };
const near = (actual, expected, label) => { for (const key of ["x", "y", "width", "height"]) assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9, `${label}: ${key} ${actual[key]} expected ${expected[key]}`); };

test("a 1920x1088 take covers the 1920x1080 frame: all of its width, its centre 1080 rows, drawn edge to edge", () => {
  const fit = editPictureFit({ width: 1920, height: 1088 }, FRAME);
  assert.equal(fit.cover, true);
  assert.deepEqual({ ...fit.source }, { x: 0, y: 4, width: 1920, height: 1080 }, "4 rows off the top and the bottom, as the master's centred crop takes them");
  assert.deepEqual({ ...fit.target }, FRAME);
  assert.equal(EDIT_COVER_ASPECT_TOLERANCE, 0.02, "the older exporter's threshold");
});

test("the boundaries are the older exporter's: the 32-pixel grid's residual covers, a different shape is contained", () => {
  for (const height of [1088, 1072]) assert.equal(editPictureFit({ width: 1920, height }, FRAME).cover, true, `1920x${height}`);
  for (const height of [1056, 1280, 1440]) assert.equal(editPictureFit({ width: 1920, height }, FRAME).cover, false, `1920x${height}`);
  for (const [width, height, why] of [[1088, 1920, "portrait"], [1440, 1440, "square"], [1920, 1440, "4:3"]]) {
    const fit = editPictureFit({ width, height }, FRAME);
    assert.equal(fit.cover, false, why);
    assert.deepEqual({ ...fit.source }, { x: 0, y: 0, width, height }, `${why}: the whole picture is shown`);
    assert.ok(fit.target.width <= FRAME.width + 1e-9 && fit.target.height <= FRAME.height + 1e-9, `${why}: inside the frame`);
  }
  near(editPictureFit({ width: 1088, height: 1920 }, FRAME).target, { x: (1920 - 612) / 2, y: 0, width: 612, height: 1080 }, "a portrait take is centred with bars, never cropped");
});

test("a picture-in-picture box is fitted by its own shape, a size not known is contained, and the shown part stays in its box", () => {
  const square = editPictureFit({ width: 1920, height: 1088 }, { x: 100, y: 50, width: 400, height: 400 });
  assert.equal(square.cover, false, "a 16:9 take in a square box is contained");
  near(square.target, { x: 100, y: 50 + (400 - 1088 * 400 / 1920) / 2, width: 400, height: 1088 * 400 / 1920 }, "contained in its box");
  const inset = editPictureFit({ width: 1920, height: 1088 }, { x: 1280, y: 720, width: 480, height: 270 });
  assert.equal(inset.cover, true, "a 16:9 box covers like the frame does");
  assert.deepEqual({ ...inset.target }, { x: 1280, y: 720, width: 480, height: 270 }, "drawn inside its box, not over the frame around it");
  assert.deepEqual({ ...inset.source }, { x: 0, y: 4, width: 1920, height: 1080 });
  assert.equal(editPictureFit({ width: 0, height: 0 }, FRAME).cover, false);
});

test("the master's graph covers exactly where the canvas does, and a contained picture keeps the graph text every earlier master used", () => {
  const contain = "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black@0";
  assert.equal(editPictureFitFilter({ width: 1920, height: 1088 }, FRAME), "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080");
  assert.equal(editPictureFitFilter({ width: 1088, height: 1920 }, FRAME), contain);
  assert.equal(editPictureFitFilter(undefined, FRAME), contain, "a size the probe could not read is contained");
});
