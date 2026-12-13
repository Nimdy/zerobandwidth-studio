import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";

/**
 * A SKETCH IS ADOPTED WITHOUT ITS PAPER (2026-09-25). On Love Has a Shape 28
 * of 43 sketches came back as a print on an off-white sheet, "edge to edge" in
 * the words notwithstanding, and five Director stills kept that margin as a
 * white frame round a photograph that the clips then carried. Driven through
 * the real panel adapter against a sandboxed store and output directory.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-sketch-paper-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const contract = await import("@/lib/projects/storyboard-panel-contract");
const { STORYBOARD_PANEL_WORKFLOW_PACKAGE_RESOURCE_ADAPTER: ADAPTER } = await import("@/lib/projects/workflow-package-resource-adapter");
const { paperMarginBox } = await import("@/lib/projects/storyboard-sketch-paper");
const { OUTPUT_DIR } = await import("@/lib/comfy/comfy-io");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
});

const W = 1440;
const H = 816;
const PAPER = { r: 246, g: 246, b: 244 };
const INK = { r: 60, g: 30, b: 70 };

/** A dark drawing, optionally laid on paper with the given margins. */
async function drawing(margin = null) {
  if (!margin) return sharp({ create: { width: W, height: H, channels: 3, background: INK } }).png().toBuffer();
  const inner = await sharp({ create: { width: W - margin.left - margin.right, height: H - margin.top - margin.bottom, channels: 3, background: INK } }).png().toBuffer();
  return sharp({ create: { width: W, height: H, channels: 3, background: PAPER } })
    .composite([{ input: inner, left: margin.left, top: margin.top }]).png().toBuffer();
}

async function edgeMeans(bytes) {
  const { data, info } = await sharp(bytes).greyscale().raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => data[y * info.width + x];
  let top = 0, bottom = 0, left = 0, right = 0;
  for (let x = 0; x < info.width; x += 1) { top += at(x, 0); bottom += at(x, info.height - 1); }
  for (let y = 0; y < info.height; y += 1) { left += at(0, y); right += at(info.width - 1, y); }
  return { width: info.width, height: info.height, top: top / info.width, bottom: bottom / info.width, left: left / info.height, right: right / info.height };
}

async function adoptOutput(bytes) {
  const project = await store.createProject({ name: `Paper ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "Paper board");
  const panel = await store.addStoryboardPanel(project.id, { beat: "the wheel bay", sketchPrompt: "a potter's wheel under a neon tube" });
  const sha = contract.storyboardPanelSourceSha256(contract.storyboardPanelSourceSnapshot({ id: project.id }, panel, null));
  const runId = randomUUID();
  assert.equal((await store.claimStoryboardPanelRender(project.id, panel.id, runId, sha)).outcome, "claimed");
  const subfolder = `storyboard/${project.id}`;
  const filename = `${randomUUID()}_00001_.png`;
  await fs.mkdir(path.join(OUTPUT_DIR, subfolder), { recursive: true });
  await fs.writeFile(path.join(OUTPUT_DIR, subfolder, filename), bytes);
  const output = { filename, subfolder, type: "output" };
  const payload = {
    recipe: { id: "storyboard-panel-sketch-words" },
    resource: { id: panel.id, sourceSha256: sha, sourceSnapshot: { projectId: project.id, width: W, height: H } },
  };
  const result = await ADAPTER.adopt({ payload, run: { id: runId, projectId: project.id }, output });
  assert.equal(result.outcome, "adopted");
  const art = (await store.getProject(project.id)).storyboardBoard.panels.find((candidate) => candidate.id === panel.id).art;
  return { art, output };
}

test("a sketch drawn on a sheet of paper is adopted as the drawing alone, at the panel's size, and the Run's own output is left as it was", async () => {
  const papered = await drawing({ left: 34, right: 33, top: 30, bottom: 32 });
  const { art, output } = await adoptOutput(papered);
  assert.notEqual(art.ref.filename, output.filename, "the adopted drawing is a copy, never the Run's output rewritten");
  assert.equal(art.ref.subfolder, output.subfolder);
  const adopted = await fs.readFile(path.join(OUTPUT_DIR, art.ref.subfolder, art.ref.filename));
  const edges = await edgeMeans(adopted);
  assert.equal(edges.width, W);
  assert.equal(edges.height, H);
  for (const side of ["top", "bottom", "left", "right"]) assert.ok(edges[side] < 100, `the ${side} edge is drawing, not paper (${edges[side].toFixed(1)})`);
  assert.deepEqual(await fs.readFile(path.join(OUTPUT_DIR, output.subfolder, output.filename)), papered, "the output bytes are untouched");
});

test("a sketch that runs to the edge, or is light on one side only, is adopted exactly as drawn", async () => {
  const bleed = await adoptOutput(await drawing());
  assert.deepEqual(bleed.art.ref, bleed.output);

  // A bright floor along the bottom edge is part of the picture, not paper.
  const floor = await sharp(await drawing())
    .composite([{ input: await sharp({ create: { width: W, height: 90, channels: 3, background: PAPER } }).png().toBuffer(), left: 0, top: H - 90 }])
    .png().toBuffer();
  const lit = await adoptOutput(floor);
  assert.deepEqual(lit.art.ref, lit.output);
});

test("the margin finder wants paper on all four sides, no deeper than a fifth of the side", () => {
  const frame = (margins, w = 200, h = 100) => {
    const gray = new Uint8Array(w * h).fill(40);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      if (x < margins.left || x >= w - margins.right || y < margins.top || y >= h - margins.bottom) gray[y * w + x] = 245;
    }
    return paperMarginBox(gray, w, h);
  };
  assert.deepEqual(frame({ left: 10, right: 12, top: 5, bottom: 6 }), { left: 13, top: 8, width: 200 - 12 - 3 - 13, height: 100 - 6 - 3 - 8 });
  assert.equal(frame({ left: 10, right: 0, top: 5, bottom: 6 }), null, "three sides of paper is not a frame");
  assert.equal(frame({ left: 10, right: 10, top: 25, bottom: 6 }), null, "a margin a quarter of the height deep is a light picture");
});
