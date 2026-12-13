import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveRenderBatchTerminal,
  selectRenderBatchShotIds,
} from "@/lib/projects/render-batch-plan";

function shot(id, patch = {}) {
  return {
    id,
    index: patch.index ?? 1,
    prompt: "render me",
    status: "draft",
    stage: "idle",
    keyframe: null,
    ...patch,
  };
}

function project(shots) {
  return { shots };
}

test("generate-all selects prompted, unfinished, unapproved shots", () => {
  const ids = selectRenderBatchShotIds(
    project([
      shot("a", { index: 1 }),
      shot("b", { index: 2, prompt: "   " }),
      shot("c", { index: 3, status: "approved" }),
      shot("d", { index: 4, stage: "done" }),
      shot("e", { index: 5, status: "failed", stage: "failed" }),
    ]),
    "generate-all",
  );
  assert.deepEqual(ids, ["a", "e"]);
});

test("generate-all renders by timeline index and skips in-flight shots", () => {
  const ids = selectRenderBatchShotIds(
    project([
      shot("late", { index: 30 }),
      shot("queued", { index: 10, status: "queued" }),
      shot("early", { index: 1 }),
      shot("rendering", { index: 20, status: "rendering" }),
    ]),
    "generate-all",
  );
  assert.deepEqual(ids, ["early", "late"]);
});

test("finalize-high selects shots with keyframes", () => {
  const ids = selectRenderBatchShotIds(
    project([
      shot("a", { index: 1 }),
      shot("b", { index: 3, keyframe: { filename: "b.png", subfolder: "", type: "output" } }),
      shot("c", { index: 2, keyframe: { filename: "c.png", subfolder: "", type: "output" }, status: "approved" }),
    ]),
    "finalize-high",
  );
  assert.deepEqual(ids, ["c", "b"]);
});

/*
 * LANDINGS FIRST. A bridge clip is admitted only when the shot it lands on
 * already has a keyframe, and the batch renders keyframe-then-clip inside each
 * shot, so in timeline order every bridge would be refused at admission and
 * drop out of the film. The batch puts each chain's landing first.
 */
const BRIDGE = "ltx25-i2v-bridge";
const KEYFRAME = { filename: "k.png", subfolder: "", type: "output" };

test("generate-all and auto-produce render a bridge chain's landing before the bridges that land on it", () => {
  const shots = [
    shot("a", { index: 1, sceneNumber: 1, ltxPackageId: BRIDGE }),
    shot("b", { index: 2, sceneNumber: 1, ltxPackageId: BRIDGE }),
    shot("c", { index: 3, sceneNumber: 1 }),
    shot("d", { index: 4, sceneNumber: 2 }),
  ];
  for (const mode of ["generate-all", "auto-produce"]) {
    assert.deepEqual(selectRenderBatchShotIds(project(shots), mode, "dgx-spark"), ["c", "b", "a", "d"], mode);
  }
});

test("a bridge whose next shot is in another scene keeps timeline order", () => {
  const ids = selectRenderBatchShotIds(
    project([
      shot("a", { index: 1, sceneNumber: 1, ltxPackageId: BRIDGE }),
      shot("b", { index: 2, sceneNumber: 2 }),
      shot("c", { index: 3, sceneNumber: 2 }),
    ]),
    "generate-all",
    "dgx-spark",
  );
  assert.deepEqual(ids, ["a", "b", "c"]);
});

test("a landing that is not a target keeps its keyframe; the bridges in front of it still render back to front", () => {
  const ids = selectRenderBatchShotIds(
    project([
      shot("x", { index: 1, sceneNumber: 1 }),
      shot("a", { index: 2, sceneNumber: 1, ltxPackageId: BRIDGE }),
      shot("b", { index: 3, sceneNumber: 1, ltxPackageId: BRIDGE }),
      shot("done", { index: 4, sceneNumber: 1, stage: "done", keyframe: KEYFRAME }),
      shot("y", { index: 5, sceneNumber: 1 }),
    ]),
    "generate-all",
    "dgx-spark",
  );
  assert.deepEqual(ids, ["x", "b", "a", "y"]);
});

test("a project-wide bridge pin chains each scene to its end, and the scene boundary splits the chains", () => {
  const pinned = {
    ...project([
      shot("a", { index: 1, sceneNumber: 1 }),
      shot("b", { index: 2, sceneNumber: 1 }),
      shot("c", { index: 3, sceneNumber: 2 }),
      shot("d", { index: 4, sceneNumber: 2 }),
    ]),
    ltxPackageId: BRIDGE,
  };
  assert.deepEqual(selectRenderBatchShotIds(pinned, "generate-all", "dgx-spark"), ["b", "a", "d", "c"]);
  /* A shot pin wins over the project pin, as it does at admission. */
  pinned.shots[0].ltxPackageId = "ltx25-i2v-two-stage";
  assert.deepEqual(selectRenderBatchShotIds(pinned, "generate-all", "dgx-spark"), ["a", "b", "d", "c"]);
});

test("keyframes-only and finalize-high keep timeline order: neither renders a clip", () => {
  const shots = [
    shot("a", { index: 1, sceneNumber: 1, ltxPackageId: BRIDGE, keyframe: KEYFRAME }),
    shot("b", { index: 2, sceneNumber: 1, ltxPackageId: BRIDGE, keyframe: KEYFRAME }),
    shot("c", { index: 3, sceneNumber: 1, keyframe: KEYFRAME }),
  ];
  assert.deepEqual(selectRenderBatchShotIds(project(shots), "keyframes-only", "dgx-spark"), ["a", "b", "c"]);
  assert.deepEqual(selectRenderBatchShotIds(project(shots), "finalize-high", "dgx-spark"), ["a", "b", "c"]);
});

test("resolveRenderBatchTerminal reports failed batches honestly", () => {
  assert.deepEqual(resolveRenderBatchTerminal({ phase: "running", failed: 0, total: 2 }), {
    phase: "completed",
    error: null,
  });
  assert.deepEqual(resolveRenderBatchTerminal({ phase: "running", failed: 2, total: 2 }), {
    phase: "failed",
    error: "All 2 shot(s) failed.",
  });
  assert.deepEqual(resolveRenderBatchTerminal({ phase: "running", failed: 1, total: 3 }), {
    phase: "failed",
    error: "1 of 3 shot(s) failed.",
  });
  assert.deepEqual(resolveRenderBatchTerminal({ phase: "stopping", failed: 0, total: 3 }), {
    phase: "stopped",
    error: null,
  });
});
