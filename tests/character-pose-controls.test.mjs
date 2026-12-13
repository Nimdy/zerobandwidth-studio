import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

async function panel(context, disabled = false) {
  const requests = [];
  const updates = [];
  const character = { id: "pose-plan", name: "Pose plan", description: "A planning fixture", views: {}, looks: [] };
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/characters/pose-plan");
    assert.equal(options.method, "PATCH");
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body), ["pose"], "pose planning cannot edit source, description or start a render");
    requests.push(body);
    return Response.json({ character: { ...character, ...body } });
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/pose-editor"] });
  const { CharacterPosePanel } = await runtime.load("@/components/pose-editor");
  const render = (nextDisabled = disabled) => runtime.render(CharacterPosePanel, { character, disabled: nextDisabled, onChange(next) { updates.push(next); } });
  await clickRendered(renderedButton(render(), "Pose editor"));
  return { render, requests, updates };
}

test("a disabled pose plan permits view inspection but exposes no editable preset, joints, strength or include toggle", async context => {
  const { render, requests } = await panel(context, true);
  let tree = render();
  const slider = renderedNodes(tree, node => node.type === "input" && node.props.type === "range")[0];
  assert.equal(slider.props.disabled, true, "strength belongs to the same disabled planning boundary");
  assert.equal(renderedNodes(tree, node => node.type === "button" && renderedText(node).includes("Reset to preset")).length, 0, "disabled joints are read-only");
  const toggles = renderedNodes(tree, node => node.type === "button" && node.props.role === "switch");
  assert.equal(toggles.length, 2);
  assert.ok(toggles.every(toggle => toggle.props.disabled));
  await clickRendered(renderedButton(tree, "Side"));
  tree = render();
  assert.match(renderedText(tree), /Adapted automatically from the front pose/);
  assert.equal(requests.length, 0, "inspection does not mutate the plan");
});

test("an enabled pose preset persists only its planning metadata and discloses the exact generation boundary", async context => {
  const { render, requests, updates } = await panel(context);
  const tree = render();
  await clickRendered(renderedButton(tree, "⟲ Reset to preset"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].pose.enabled, true);
  assert.equal(Object.keys(requests[0].pose.views).join(), "front");
  assert.deepEqual(updates[0].pose, requests[0].pose);
  assert.match(renderedText(render()), /No current generation lane consumes this pose/);
  assert.doesNotMatch(renderedText(render()), /Character Studio generation is paused/);
});
