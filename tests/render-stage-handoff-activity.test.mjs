import test from "node:test";
import assert from "node:assert/strict";
import { writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import * as stage from "@/lib/projects/render-stage-server";
import { readActivity } from "@/lib/projects/activity";

test("the real render-stage catch distinguishes typed worker detachment from an owned failure with identical words", async parent => {
  assert.equal(typeof stage.RenderWorkerDetachedError, "function", "worker handoff has a typed cause");
  for (const detached of [true, false]) await parent.test(detached ? "detached" : "owned", async t => {
    const shot = { ...mkShot({ id: "shot", status: "queued", stage: "clip", keyframe: ref("still.png"), width: 1920, height: 1088 }), promptId: "run" };
    const project = mkProject([shot], { id: detached ? "handoff" : "owned-failure" });
    await writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
    const message = "The GPU worker lost its shared reservation before submission.";
    const error = detached ? new stage.RenderWorkerDetachedError(message) : new Error(message);
    let fenceCalls = 0;
    t.mock.method(globalThis, "fetch", () => assert.fail("preparation must stop before any transport"));
    await assert.rejects(stage.queueRenderStage({
      projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference", trackingPromptId: "run",
      assertLive() { fenceCalls += 1; throw error; },
    }), caught => caught === error);
    assert.equal(fenceCalls, 1);
    const activity = await readActivity(project.id);
    assert.equal(activity.length, 1);
    assert.equal(activity[0].level, detached ? "warn" : "error");
    assert.equal(activity[0].shotId, shot.id);
    if (detached) {
      assert.match(activity[0].message, /worker.*detached|handed off/i);
      assert.doesNotMatch(activity[0].message, /Render error/);
    } else assert.match(activity[0].message, /Render error/);
    const saved = JSON.parse(await readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8"));
    assert.equal(saved.projects[0].shots[0].promptId, "run");
    assert.equal(saved.projects[0].shots[0].status, "queued");
  });
});
