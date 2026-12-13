import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-ingredients-delete-busy-"));
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const {
  deleteIngredientsRender,
  getIngredientsRender,
  settleIngredientsRender,
} = await import("@/lib/projects/ingredients-store");

const render = (id, overrides = {}) => ({
  id,
  promptId: `${id}-prompt`,
  prompt: `${id} prompt`,
  video: null,
  status: "rendering",
  error: null,
  createdAt: "2026-07-13T12:00:00.000Z",
  updatedAt: "2026-07-13T12:00:00.000Z",
  ...overrides,
});

async function writeRenders(renders) {
  await fs.mkdir(tmp, { recursive: true });
  await fs.writeFile(
    path.join(tmp, "ingredients-renders.json"),
    JSON.stringify({ renders }),
    "utf8",
  );
}

async function readRenders() {
  return JSON.parse(
    await fs.readFile(path.join(tmp, "ingredients-renders.json"), "utf8"),
  ).renders;
}

beforeEach(async () => {
  await writeRenders([]);
});

after(async () => {
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("deletion refuses every rendering record that can still own settlement", async () => {
  const active = [
    render("ingredients", { stage: "keyframe", sheet: null }),
    render("effect", {
      effectId: "water",
      effectLabel: "Water",
      shotId: "shot-1",
    }),
    render("inpaint-chunked", {
      effectId: "inpaint",
      effectLabel: "Inpaint/Outpaint",
      shotId: "shot-1",
      chunkTotal: 4,
    }),
  ];

  for (const candidate of active) {
    await writeRenders([candidate]);
    const deletion = await deleteIngredientsRender(candidate.id);
    assert.equal(deletion.outcome, "busy");
    assert.equal(deletion.render.id, candidate.id);
    assert.deepEqual(await readRenders(), [candidate]);
  }
});

test("terminal single-pass and chunked records remain deletable", async () => {
  const completedChunked = render("completed-chunked", {
    status: "completed",
    effectId: "inpaint",
    chunkTotal: 3,
    video: { filename: "done.mp4", subfolder: "video/inpaint", type: "output" },
  });
  const failed = render("failed", {
    status: "failed",
    effectId: "water",
    error: "ComfyUI failed",
  });
  await writeRenders([completedChunked, failed]);

  const first = await deleteIngredientsRender(completedChunked.id);
  assert.equal(first.outcome, "deleted");
  assert.equal(first.render.id, completedChunked.id);
  assert.deepEqual((await readRenders()).map((candidate) => candidate.id), ["failed"]);

  const second = await deleteIngredientsRender(failed.id);
  assert.equal(second.outcome, "deleted");
  assert.deepEqual(await readRenders(), []);
  assert.equal((await deleteIngredientsRender("missing")).outcome, "not-found");
});

test("a concurrent delete queued before settlement cannot erase the settlement key", async () => {
  const active = render("chunked", {
    effectId: "inpaint",
    chunkTotal: 5,
  });
  await writeRenders([active]);

  const deletion = deleteIngredientsRender(active.id);
  const settlement = settleIngredientsRender(active.promptId, {
    status: "completed",
    video: { filename: "final.mp4", subfolder: "video/inpaint", type: "output" },
  });

  const [deleteResult, settled] = await Promise.all([deletion, settlement]);
  assert.equal(deleteResult.outcome, "busy");
  assert.equal(settled.status, "completed");
  const persisted = await getIngredientsRender(active.id);
  assert.equal(persisted.status, "completed");
  assert.equal(persisted.video.filename, "final.mp4");
});

test("settlement queued first makes a concurrent delete safely terminal", async () => {
  const active = render("single", { effectId: "deblur" });
  await writeRenders([active]);

  const settlement = settleIngredientsRender(active.promptId, { status: "failed", error: "failed" });
  const deletion = deleteIngredientsRender(active.id);
  const [settled, deleteResult] = await Promise.all([settlement, deletion]);

  assert.equal(settled.status, "failed");
  assert.equal(deleteResult.outcome, "deleted");
  assert.deepEqual(await readRenders(), []);
});
