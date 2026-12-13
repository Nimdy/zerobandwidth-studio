/**
 * THE BATCH DRAWS A SET PIECE IN THE ONE ORDER THAT WORKS (MEASURED_REFERENCE
 * §8bw): the opening's still, the landing's bind (an edit of that still), the
 * landing's still, the bridge clip between them, then the landing's own clip.
 *
 * Driven through the real loop (`runBatch`) with recorded fakes for what it
 * calls (`tests/fixtures/set-piece-batch.mjs`), so the ORDER is the loop's own:
 * a batch that walked the chain landings-first would ask for the landing's bind
 * before its opening had a still, and the bind would be refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { recordingDependencies, setPieceProject } from "./fixtures/set-piece-batch.mjs";

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const { runBatch } = await import("@/lib/projects/render-batch-server");
const { selectRenderBatchShotIds } = await import("@/lib/projects/render-batch-plan");
const { createRenderBatchJob, getRenderBatchJob } = await import("@/lib/projects/gpu-job-store");

async function runSetPiece(options = {}) {
  const project = setPieceProject();
  const targets = selectRenderBatchShotIds(project, "generate-all", "dgx-spark");
  const batch = createRenderBatchJob(project.id, "generate-all", targets);
  const recorded = recordingDependencies(project, options);
  await runBatch(batch.id, recorded.deps);
  return { ...recorded, targets, state: getRenderBatchJob(batch.id), project };
}

test("a set piece renders opening still, landing bind, landing still, bridge clip, landing clip", async () => {
  const run = await runSetPiece();
  assert.deepEqual(run.targets, ["shot-a", "shot-b"], "the chain walks forward: the landing edits the opening's still");
  assert.deepEqual(run.steps, ["keyframe:shot-a", "bind:shot-b", "keyframe:shot-b", "clip:shot-a", "clip:shot-b"]);
  assert.ok(run.binds.every((outcome) => outcome.outcome === "bound"), "the landing was bound from a still that existed");
  assert.equal(run.state.done, 2);
  assert.equal(run.state.failed, 0);
  assert.equal(run.state.phase, "completed");
  assert.ok(run.activity.some((line) => /Bridge clip waits for its landing's still/.test(line)), "the wait is said, not silent");
});

test("a failed landing still counts its bridge as failed and says so", async () => {
  const run = await runSetPiece({ failStill: "shot-b" });
  assert.deepEqual(run.steps, ["keyframe:shot-a", "bind:shot-b", "keyframe:shot-b"], "no bridge clip onto a still that does not exist");
  assert.equal(run.state.failed, 2, "the landing's still and the bridge clip stranded by it");
  assert.ok(run.activity.some((line) => /Bridge clip not rendered · “Opening” lands on this still, which failed/.test(line)), JSON.stringify(run.activity));
});
