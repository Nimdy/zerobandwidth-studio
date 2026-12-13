import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * THE SPARK'S DEFAULTS, AS THE SPARK WRITES THEM (2026-09-28).
 *
 * The audit of what drew the Spark's pictures found Z-Image Turbo, the RTX
 * 5090's words model, reached by DEFAULTS nobody chose: every board read its
 * sketch engine as "quick" (92 Z-Image sketches, 82 then edited by klein as a
 * still's Image 1), and every world concept and casting proof was stored with
 * no engine (5 of 5 Z-Image). And two Qwen lanes had no host check at
 * admission at all, so a Run and its receipt were created on the Spark and died
 * at the worker's door: the Scene Builder style proof, and the conditioned
 * keyframe lane the render batch falls back to.
 *
 * This file runs as the Spark. A board and a concept are born on klein; both
 * Qwen lanes refuse before they read a project, so before anything exists.
 * The 5090's side of each default is held by tests/dgx-swimlane-guard.test.mjs
 * and by the suite's own rtx5090 profile, under which every other store test
 * writes byte-identical records.
 */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const store = await import("@/lib/projects/store");
const styleProof = await import("@/lib/projects/scene-builder-style-proof-server");
const conditioned = await import("@/lib/projects/project-keyframe-conditioned-workflow-package-server");

test("a board is born drawing sketches with klein base on the Spark", async () => {
  const project = await store.createProject({ name: "Spark board" });
  const board = await store.createStoryboardBoard(project.id, "Board");
  assert.equal(board.sketchEngine, "flux2-klein-base");
});

test("world concepts are born on the Spark's concept engine, klein base at high quality", async () => {
  const project = await store.createProject({ name: "Spark worlds" });
  await store.createStoryboardBoard(project.id, "Board");
  const board = await store.setStoryboardConcepts(project.id, [{
    title: "Salt flat", tags: ["dusk"], target: ["wide"], design: "A salt flat at dusk.", style: ["painted"],
    thinking: "Open.", angle: "wide", words: "a salt flat at dusk",
  }]);
  assert.equal(board.concepts.length, 1);
  assert.equal(board.concepts[0].engine, "flux2-klein-card");
});

test("the Scene Builder style proof refuses on the Spark before it reads anything", async () => {
  await assert.rejects(
    styleProof.admitSceneBuilderStyleProofSet({ projectId: "no-such-project", sessionId: "no-such-session" }),
    (error) => {
      assert.equal(error.code, "package-unavailable", "the host refusal, not a 404 from reading the project");
      assert.equal(error.status, 409);
      assert.match(error.message, /runs only on the RTX 5090/);
      assert.match(error.message, /FLUX\.2 klein/);
      return true;
    },
  );
});

test("the conditioned keyframe lane refuses on the Spark before it observes a Shot", async () => {
  let observed = 0;
  await assert.rejects(
    conditioned.admitProjectKeyframeConditionedWorkflowPackage(
      { projectId: "no-such-project", shotId: "no-such-shot" },
      { getProject: async () => { observed += 1; return null; } },
    ),
    (error) => {
      assert.equal(error.code, "package-unavailable");
      assert.match(error.message, /runs only on the RTX 5090/);
      assert.match(error.message, /accept one in the Shot's still editor/);
      return true;
    },
  );
  assert.equal(observed, 0, "nothing was read, so nothing could be written");
});

/*
 * BREAKS WATCHED FAIL (2026-09-28), each restored after:
 *  - `createStoryboardBoard` without the born engine → the board test
 *  - `setStoryboardConcepts` without `conceptEngineAtBirth` → the concept test
 *  - the style proof's host check disabled → the project read's 404 arrives
 *    instead of the host's sentence
 *  - the conditioned lane's host check disabled → it observes the Shot
 */
