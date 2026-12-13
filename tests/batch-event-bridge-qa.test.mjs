/**
 * AN EVENT BRIDGE'S COLOUR IS ITS EVENT, NOT A DEFECT (review of the set-piece
 * design, 2026-09-26).
 *
 * The clip gate retakes a take whose palette moves past its floors (spread 4,
 * jump 5) with a random seed and keeps the take that moved less. The E3 bridges
 * on Love Has a Shape #3 -- a column of white-hot light bursting out of the
 * wheel, pink rings across the floor -- measured spread 6.58 / jump 2.94 (seed
 * 1728835301) and spread 4.04 / jump 7.03 (seed 11) with the repo's own
 * `inspect_clip.py`: both over the floors, both the take the owner wanted. So
 * a bridge onto a derived landing is kept (`clipQaVerdict`), and the batch says
 * which takes are such bridges. (Until 2026-12-06 a bridge was still judged by
 * its face; the face-morph criterion went with InsightFace, §8dz.)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { recordingDependencies, setPieceProject } from "./fixtures/set-piece-batch.mjs";

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const { clipQaVerdict, runBatch } = await import("@/lib/projects/render-batch-server");
const { batchClipIsEventBridge, selectRenderBatchShotIds } = await import("@/lib/projects/render-batch-plan");
const { createRenderBatchJob } = await import("@/lib/projects/gpu-job-store");

/* The E3 bridges, as the repo's inspect_clip.py measured them (2026-09-26). */
const E3 = Object.freeze([
  { seed: 1728835301, colorSpread: 6.58, colorJumpMax: 2.94 },
  { seed: 11, colorSpread: 4.04, colorJumpMax: 7.03 },
]);

test("the measured event bridges are kept as event bridges and retaken as anything else", () => {
  for (const take of E3) {
    const metrics = { colorSpread: take.colorSpread, colorJumpMax: take.colorJumpMax };
    assert.deepEqual(clipQaVerdict(metrics, { eventBridge: true }), { keep: true, colour: false }, `seed ${take.seed}`);
    const cut = clipQaVerdict(metrics, { eventBridge: false });
    assert.equal(cut.keep, false, `seed ${take.seed}: an ordinary take this colourful is the blackout class`);
    assert.equal(cut.colour, true);
  }
  /* The gate reads colour only: a face-similarity number left on old metrics retakes nothing. */
  assert.deepEqual(clipQaVerdict({ colorSpread: 1, colorJumpMax: 1, identitySelf: 0.2 }, { eventBridge: true }), { keep: true, colour: false });
  assert.deepEqual(clipQaVerdict({ colorSpread: 1, colorJumpMax: 1, identitySelf: 0.2 }, { eventBridge: false }), { keep: true, colour: false });
  /* A healthy take is kept either way. */
  assert.equal(clipQaVerdict({ colorSpread: 2.1, colorJumpMax: 1.4 }, { eventBridge: false }).keep, true);
  assert.equal(clipQaVerdict({ colorSpread: 2.1, colorJumpMax: 1.4 }, { eventBridge: true }).keep, true);
});

test("the batch passes eventBridge for a bridge onto a derived landing, and only for it", async () => {
  const project = setPieceProject();
  const targets = selectRenderBatchShotIds(project, "generate-all", "dgx-spark");
  const recorded = recordingDependencies(project);
  await runBatch(createRenderBatchJob(project.id, "generate-all", targets).id, recorded.deps);
  assert.deepEqual(recorded.eventBridge, { "shot-a": true, "shot-b": false }, "the bridge onto the landing, not the landing's own clip");
  /* A bridge onto a separately drawn landing is no event bridge: its colour is judged as before. */
  const drawn = setPieceProject({ derived: false });
  assert.equal(batchClipIsEventBridge(drawn, drawn.shots[0], "dgx-spark"), false);
  assert.equal(batchClipIsEventBridge(project, project.shots[0], "dgx-spark"), true);
  assert.equal(batchClipIsEventBridge(project, project.shots[1], "dgx-spark"), false);
});
