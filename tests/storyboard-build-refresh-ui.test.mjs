import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

async function fixture(context, { projectResponse } = {}) {
  const panel = { id: "supplied-panel", order: 0, sceneNumber: 1, beat: "Before existence", sketchPrompt: "A black-indigo field", camera: "micro-drift", holdSeconds: 4, subjectArrows: [], seed: 42, art: null, artRunId: null };
  const board = { version: 1, id: "supplied-board", title: "Imported storyboard", panels: [panel], approvedAt: "2026-09-07T00:00:00Z", updatedAt: "2026-09-07T00:00:00Z" };
  const before = mkProject([], { storyboardBoard: board });
  const shot = mkShot({ id: "built-shot", label: panel.beat, storyboardPanelId: panel.id });
  const after = JSON.parse(JSON.stringify({ ...before, shots: [shot], updatedAt: "2026-09-07T00:00:01Z", visualRule: "Saved during build" }));
  const requests = [], updates = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url, options });
    if (url === `/api/projects/${before.id}/storyboard-board/build`) {
      return options.method === "POST"
        ? Response.json({ shots: [shot], warnings: [] }, { status: 201 })
        : Response.json({ plan: { shots: [], warnings: [] }, approved: true, builtPanelIds: [panel.id] });
    }
    assert.equal(url, `/api/projects/${before.id}`, "refresh reads the owning project, not a guessed local Shot merge");
    return projectResponse ? projectResponse(after) : Response.json({ project: after });
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-board", "@/components/storyboard/storyboard-build-panel"] });
  const { StoryboardBoard } = await runtime.load("@/components/storyboard/storyboard-board");
  const render = () => runtime.render(StoryboardBoard, { project: before, onProjectChanged(next) { updates.push(next); } });
  await clickRendered(renderedButton(render(), "Build the project approved Open"));
  return { render, requests, updates, before, after };
}

test("the actual Board Build refreshes the workspace with the saved project and its new Shots", async context => {
  const panel = await fixture(context);
  await clickRendered(renderedButton(panel.render(), "Build the shots"));
  assert.deepEqual(panel.updates, [panel.after], "Scenes / Shots must receive the complete saved project after Build");
  assert.equal(panel.requests.filter(request => request.options.method === "POST").length, 1);
  assert.equal(panel.requests.filter(request => request.url === `/api/projects/${panel.before.id}`).length, 1);
});

test("a failed post-Build project refresh is visible and cannot report a stale project as current", async context => {
  const panel = await fixture(context, { projectResponse: () => Response.json({ error: "Project refresh unavailable" }, { status: 503 }) });
  await clickRendered(renderedButton(panel.render(), "Build the shots"));
  assert.match(renderedText(panel.render()), /Project refresh unavailable/);
  assert.equal(panel.updates.length, 0);
});
