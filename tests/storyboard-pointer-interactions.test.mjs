import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject } from "./helpers.mjs";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

async function editor(context) {
  const panel = { id: "panel", order: 0, sceneNumber: 1, beat: "Field", sketchPrompt: "A black-indigo field", camera: "static", holdSeconds: 4, subjectArrows: [], seed: 4, art: null, artRunId: null };
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/projects/project/storyboard-board/panels/panel");assert.equal(options.method, "PATCH");
    requests.push(JSON.parse(options.body));return Response.json({ panel: { ...panel, ...requests.at(-1) }, board: null });
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-panel-editor"] });
  const { StoryboardPanelEditor } = await runtime.load("@/components/storyboard/storyboard-panel-editor");
  const render = () => runtime.render(StoryboardPanelEditor, { projectId: "project", panel, styleContract: null, sketchFidelity: "drawn", sketchMedium: "graphite", sceneSetting: "", onClose() {}, onBoardChanged() {}, onPanelSettled() {} });
  const frame = () => renderedNodes(render(), node => !!node.props.onPointerDown)[0];
  const captures = [];const box = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 100 }), setPointerCapture(id) { captures.push(id); } };
  frame().props.ref.current = box;
  const point = (x,y) => ({ clientX:x,clientY:y,pointerId:1,currentTarget:box });
  return { render, frame, point, captures, requests };
}

test("panel arrows stage a clamped pointer gesture locally and save only on Save panel", async context => {
  const p = await editor(context);
  p.frame().props.onPointerDown(p.point(30,40));assert.deepEqual(p.captures,[1]);
  p.frame().props.onPointerMove(p.point(90,70));
  const preview = renderedNodes(p.render(), node => String(node.props.component).endsWith(":StoryboardArrowOverlay"))[0];
  assert.equal(preview.props.subjectArrows.length, 1, "pointer down begins a visible draft arrow");
  assert.deepEqual(preview.props.subjectArrows[0].to, {x:.4,y:.5}, "the drawn draft follows movement before release");
  p.frame().props.onPointerUp(p.point(250,150));
  assert.equal(p.requests.length,0,"drawing is a local draft, not an admission or source write");
  await clickRendered(renderedButton(p.render(),"Save panel"));
  assert.equal(p.requests.length,1);assert.equal(p.requests[0].subjectArrows.length,1,"release saves the drawn arrow");const [arrow]=p.requests[0].subjectArrows;
  assert.deepEqual(arrow.from,{x:.1,y:.2});assert.deepEqual(arrow.to,{x:1,y:1});assert.equal(arrow.note,"");
  assert.equal(p.requests[0].sketchPrompt,"A black-indigo field");
});

test("a panel click without a drawn gesture does not create a zero-length arrow", async context => {
  const p=await editor(context);p.frame().props.onPointerDown(p.point(30,40));p.frame().props.onPointerUp(p.point(30,40));
  await clickRendered(renderedButton(p.render(),"Save panel"));assert.deepEqual(p.requests[0].subjectArrows,[]);
});


test("panel camera help connects its arrows and caption to the built or refreshed clip prompt", async context => {
  const p = await editor(context);
  const copy = renderedText(p.render());
  assert.match(copy, /Draws the blue arrows and sets the camera caption\./);
  assert.match(copy, /Adds the camera instruction to the clip prompt/);
  assert.match(copy, /when you build or refresh Shots\./);
  assert.doesNotMatch(copy, /It reaches no prompt/);
  assert.equal(p.requests.length, 0, "reading the camera guidance performs no mutation");
});


test("panel header explains that board edits reach Shots only through build or refresh", async context => {
  const p = await editor(context);
  const copy = renderedText(p.render());
  assert.match(copy, /Edits stay on the board until you build or refresh Shots to carry these settings across\./);
  assert.doesNotMatch(copy, /Nothing on this panel changes what a Shot renders/);
  assert.equal(p.requests.length, 0);
});

test("mounted board header explains that board edits reach Shots only through build or refresh", async context => {
  context.mock.method(globalThis, "fetch", () => assert.fail("reading board guidance must not call an API"));
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-board"] });
  const { StoryboardBoard } = await runtime.load("@/components/storyboard/storyboard-board");
  const copy = renderedText(runtime.render(StoryboardBoard, { project: mkProject([]), onProjectChanged() {} }));
  assert.match(copy, /Edits stay on the board until you build or refresh Shots to carry these settings across\./);
  assert.doesNotMatch(copy, /Panels here do not change what a Shot renders/);
});
