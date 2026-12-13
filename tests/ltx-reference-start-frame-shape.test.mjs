import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const sandbox = mkdtempSync(path.join(os.tmpdir(), "zb-start-frame-shape-"));
test.after(() => rmSync(sandbox, { recursive: true, force: true }));
process.env.COMFY_OUTPUT_DIR = path.join(sandbox, "output");
process.env.COMFY_INPUT_DIR = path.join(sandbox, "input");
await mkdir(process.env.COMFY_OUTPUT_DIR, { recursive: true });
await mkdir(process.env.COMFY_INPUT_DIR, { recursive: true });

const sharp = (await import("sharp")).default;
const {
  assertLtxReferenceStartFrameShape,
  LtxReferenceStartFrameShapeError,
} = await import("@/lib/projects/ltx-reference-source-server");

/**
 * The lane accepts ONE start-frame shape: the shot's own.
 *
 * Measured 2026-08-16 — a 768x960 portrait panel adopted onto a 16:9 shot lost
 * 57.3% of its height to `LTXVImgToVideoInplace`'s center crop, and the clip
 * became a different person by its last frame (0.083 vs 0.581 aspect-matched, at
 * the same strength). These tests exist so that cannot be queued again.
 */

async function writeImage(name, width, height) {
  const file = path.join(process.env.COMFY_OUTPUT_DIR, name);
  await sharp({
    create: { width, height, channels: 3, background: { r: 20, g: 20, b: 20 } },
  }).png().toFile(file);
  return { filename: name, subfolder: "", type: "output" };
}

const project = { ltxRenderBudgetId: null };
const shot16x9 = { label: "S1 · Close", width: 1536, height: 864, ltxRenderBudgetId: null };

test("a keyframe at the shot's own geometry is accepted", async () => {
  // What the sovereign project-keyframe package produces, every time.
  const ref = await writeImage("kf-canvas.png", 1536, 864);
  await assertLtxReferenceStartFrameShape(project, shot16x9, ref);
});

test("the /32 quantisation residual alone never blocks a render", async () => {
  // 1536x864 renders 960x512 -> 5.2% is unavoidable on this grid. A guard that
  // refused it would refuse EVERY ordinary 16:9 take.
  const ref = await writeImage("kf-latent.png", 960, 512);
  await assertLtxReferenceStartFrameShape(project, shot16x9, ref);
});

test("a portrait character panel on a landscape shot is refused, with both geometries named", async () => {
  const ref = await writeImage("kf-portrait.png", 768, 960);
  const error = await assertLtxReferenceStartFrameShape(project, shot16x9, ref)
    .then(() => null, (thrown) => thrown);
  assert.ok(error instanceof LtxReferenceStartFrameShapeError, `got ${error}`);
  assert.equal(error.status, 409);
  assert.match(error.message, /768×960/);
  // 1920x1088, not the 960x544 this asserted before 2026-08-25: the default
  // render budget moved to `upscaled-2x`, so the latent the start frame is
  // cropped against is the UPSCALED one. The loss is unchanged at 54.7% because
  // both geometries are the same 16:9-on-a-/32-grid shape.
  assert.match(error.message, /1920×1088/);
  assert.match(error.message, /54\.7%/);
  assert.match(error.message, /removes the face/);
  // A refusal that does not say how to proceed is the failure mode this repo
  // keeps re-learning: name both ways out.
  assert.match(error.message, /1536×864/);
  assert.match(error.message, /No render was queued/);
});

test("the full-body panel is refused too — it was the 'face 0px' case", async () => {
  // 83px of face as stored, 0px as conditioned. The panel was never the problem.
  const ref = await writeImage("kf-body.png", 768, 1152);
  await assert.rejects(
    () => assertLtxReferenceStartFrameShape(project, shot16x9, ref),
    LtxReferenceStartFrameShapeError,
  );
});

test("a portrait shot accepts the portrait panel that a landscape shot refuses", async () => {
  // The rule is about the PAIR, not about portraits. 768x960 renders 640x800.
  const ref = await writeImage("kf-portrait-ok.png", 768, 960);
  await assertLtxReferenceStartFrameShape(
    project,
    { label: "S1 · Portrait", width: 768, height: 960, ltxRenderBudgetId: null },
    ref,
  );
});

test("a landscape plate on a portrait shot is refused on the horizontal axis", async () => {
  const ref = await writeImage("kf-wide.png", 1536, 864);
  const error = await assertLtxReferenceStartFrameShape(
    project,
    { label: "S2 · Portrait", width: 768, height: 960, ltxRenderBudgetId: null },
    ref,
  ).then(() => null, (thrown) => thrown);
  assert.ok(error instanceof LtxReferenceStartFrameShapeError);
  assert.match(error.message, /left and right/);
});

test("an unmeasurable start frame is passed over, not converted into a second failure", async () => {
  // This guard owns exactly one hazard: a VALID image of the wrong shape, which
  // ComfyUI crops silently. An undecodable start frame already fails loudly at
  // LoadImage, and its bytes are covered by the frozen-artifact identity check.
  // Refusing it here too would invent a second failure mode for a condition
  // already handled — and would make the check subtractive rather than purely
  // additive. Asserting the refusal was this file's own first mistake; eleven
  // enqueue tests using placeholder bytes caught it before it shipped.
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, "kf-broken.png"), "not a png");
  await assertLtxReferenceStartFrameShape(
    project,
    shot16x9,
    { filename: "kf-broken.png", subfolder: "", type: "output" },
  );

  // A missing file behaves the same way, for the same reason.
  await assertLtxReferenceStartFrameShape(
    project,
    shot16x9,
    { filename: "kf-absent.png", subfolder: "", type: "output" },
  );
});
