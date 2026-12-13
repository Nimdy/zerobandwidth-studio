/**
 * A CHARACTER'S MOTION REFERENCE (2026-09-15): the Full Body, the Headshot and
 * the Back side by side at the clip's shape, each figure filling its panel's
 * height, the Headshot's panel widest, no text, the same bytes for the same
 * views. Held on synthetic views whose backgrounds behave like the rig's
 * studio uploads: a floor that darkens down the frame, a headshot the frame
 * cuts at the chest.
 */
import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";

const M = await import("@/lib/projects/character-motion-reference");

/** A plain studio view: light grey that darkens toward the floor, a dark figure in a box. */
async function view(width, height, figure, { floor = true } = {}) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    /* The floor: the lowest quarter darkens by up to 60 levels, well past the figure threshold. */
    const shade = floor && y > height * 0.75 ? Math.round(60 * ((y - height * 0.75) / (height * 0.25))) : 0;
    for (let x = 0; x < width; x += 1) {
      const inside = x >= figure.left && x < figure.left + figure.width && y >= figure.top && y < figure.top + figure.height;
      const value = inside ? 40 : 225 - shade;
      raw[(y * width + x) * 3] = value;
      raw[(y * width + x) * 3 + 1] = value;
      raw[(y * width + x) * 3 + 2] = inside ? 60 : value;
    }
  }
  return new Uint8Array(await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer());
}

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("three views side by side at 1920x1088: the Headshot's panel widest, each figure filling its panel's height, the floor not taken for the figure", async () => {
  const body = await view(600, 1200, { left: 250, top: 100, width: 100, height: 900 });
  const headshot = await view(600, 800, { left: 150, top: 200, width: 300, height: 600 }, { floor: false });
  const back = await view(600, 1200, { left: 260, top: 120, width: 90, height: 880 });
  const out = await M.composeMotionReference([{ view: "back", bytes: back }, { view: "headshot", bytes: headshot }, { view: "body", bytes: body }], { backdrop: "own" });
  const meta = await sharp(out.png).metadata();
  assert.deepEqual([meta.width, meta.height], [1920, 1088], "the clip's shape, divisible by 32");
  assert.deepEqual(out.panels.map((panel) => [panel.view, panel.width]), [["body", 557], ["headshot", 806], ["back", 557]], "laid out body, headshot, back; the headshot's panel widest");
  const [bodyPanel, headshotPanel, backPanel] = out.panels;
  assert.equal(bodyPanel.placed.height, 1088 - 2 * M.MOTION_REFERENCE_MARGIN, "the full body fills its panel's height");
  assert.ok(bodyPanel.trimmed.height < 1000, `the darkening floor is background, not figure (figure box ${bodyPanel.trimmed.height} px tall)`);
  assert.equal(backPanel.placed.height, 1088 - 2 * M.MOTION_REFERENCE_MARGIN);
  assert.equal(headshotPanel.placed.top + headshotPanel.placed.height, 1088, "a view the frame cuts sits against that edge, so its cut edge is never smeared outward");
  const again = await M.composeMotionReference([{ view: "body", bytes: body }, { view: "headshot", bytes: headshot }, { view: "back", bytes: back }], { backdrop: "own" });
  assert.equal(sha(again.png), sha(out.png), "the same views give the same bytes, whatever order they are given in");
});

test("the backdrop: each view's own background carried outward, or black", async () => {
  const body = await view(600, 1200, { left: 250, top: 100, width: 100, height: 900 }, { floor: false });
  const headshot = await view(600, 800, { left: 150, top: 200, width: 300, height: 600 }, { floor: false });
  const own = await M.composeMotionReference([{ view: "body", bytes: body }, { view: "headshot", bytes: headshot }], { backdrop: "own" });
  const black = await M.composeMotionReference([{ view: "body", bytes: body }, { view: "headshot", bytes: headshot }], { backdrop: "black" });
  assert.deepEqual(own.panels.map((panel) => panel.width), [768, 1152], "two views: body and a wider headshot");
  const pixel = async (png, x, y) => { const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true }); const at = (y * info.width + x) * info.channels; return [data[at], data[at + 1], data[at + 2]]; };
  assert.deepEqual(await pixel(own.png, 2, 2), [225, 225, 225], "own: the corner is the view's own studio grey");
  assert.deepEqual(await pixel(black.png, 2, 2), [0, 0, 0], "black: the corner is black");
  assert.notEqual(sha(own.png), sha(black.png));
});

test("a size not divisible by 32, no view, or a view twice is refused", async () => {
  const body = await view(200, 400, { left: 80, top: 40, width: 40, height: 300 });
  await assert.rejects(M.composeMotionReference([{ view: "body", bytes: body }], { backdrop: "own", width: 1920, height: 1080 }), /divisible by 32/);
  await assert.rejects(M.composeMotionReference([], { backdrop: "own" }), /at least one view/);
  await assert.rejects(M.composeMotionReference([{ view: "body", bytes: body }, { view: "body", bytes: body }], { backdrop: "own" }), /given once/);
});
