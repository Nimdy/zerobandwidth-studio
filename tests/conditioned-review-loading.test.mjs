import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText } from "./component-runtime.mjs";

for (const [current, phase, expected] of [
  [true, null, "Loading saved Run"],
  [true, "queued", "Loading saved Run"],
  [false, null, "Loading saved Run"],
  [false, "completed", "Loading saved Run"],
  [false, "queued", "Waiting for the GPU"],
  [false, "rendering", "Generating the keyframe"],
]) {
  test(`conditioned review describes ${current ? "adopted" : "pending"} Run ${phase ?? "before status"} without inventing GPU activity`, async (context) => {
    const requests = [];
    context.mock.method(globalThis, "fetch", async (url, options = {}) => {
      requests.push({ url, method: options.method ?? "GET" });
      if (url.startsWith("/api/comfy/status/")) {
        return phase ? Response.json({ phase }) : new Promise(() => {});
      }
      if (url.includes("/keyframe/conditioned/runs/")) return new Promise(() => {});
      throw new Error(`Unexpected read: ${url}`);
    });
    context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const previousWindow = globalThis.window;
    globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
    const runtime = await componentRuntime({ mountEffects: true });
    context.after(() => {
      runtime.dispose();
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    });
    const { ProjectKeyframeConditionedWorkbench } = await runtime.load("@/components/project-keyframe-conditioned-workbench");
    const props = { projectId: "project", shotId: "shot", runId: "run", keyframeIsCurrent: current,
      onClose() {}, onAdopted() { assert.fail("reading cannot adopt"); } };
    runtime.render(ProjectKeyframeConditionedWorkbench, props);
    await runtime.flushEffects();
    const text = renderedText(runtime.render(ProjectKeyframeConditionedWorkbench, props));
    assert.ok(text.includes(expected), text);
    if (expected === "Loading saved Run") {
      assert.doesNotMatch(text, /Waiting for the GPU|Generating the keyframe|Loading the image model/);
      assert.match(text, /Reading the Run status and its saved output/);
    }
    assert.ok(requests.length > 0);
    assert.ok(requests.every(request => request.method === "GET"));
  });
}
