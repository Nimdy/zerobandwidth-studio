import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { componentRuntime, clickRendered, renderedButton, renderedText } from "./component-runtime.mjs";

async function workbench(context, { phase = "ready", sourceCurrent = true, post } = {}) {
  const character = { id: "look-character", name: "Look fixture", views: { body: { filename: "body.png", subfolder: "fixture", type: "output" } } };
  const look = { id: "look-plan", name: "Silver coat", description: "Exact saved coat plan" };
  const run = { id: "displayed-look-run", seed: 123, recipeId: "character-look", recipeVersion: 1, planSha256: "a".repeat(64), headshotSha256: "b".repeat(64), fullBodySha256: "c".repeat(64) };
  const projection = { phase, character, look, run: phase === "ready" ? null : run, sourceCurrent,
    candidate: phase === "completed" ? { href: "/api/characters/fixture/output/hash", sha256: "d".repeat(64), byteLength: 1234, outputReceiptEventId: "exact-output-event" } : null,
  };
  const requests = [], updates = [];
  let closed = 0;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url, options });
    if (options.method === "POST") return post ? post(url, options, projection) : Response.json({ projection: { ...projection, phase: JSON.parse(options.body).decision === "use-new" ? "adopted" : "discarded" } });
    assert.equal(url, "/api/characters/look-character/looks/look-plan/runs");
    return Response.json(projection);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/cast/character-look-workbench"] });
  const { CharacterLookWorkbench } = await runtime.load("@/components/cast/character-look-workbench");
  const render = () => runtime.render(CharacterLookWorkbench, { character, look, onClose() { closed++; }, onCharacterChange(next) { updates.push(next); } });
  render(); await runtime.flushEffects();
  context.after(() => runtime.dispose());
  return { render, requests, updates, closed: () => closed };
}

test("Look Generate admits through its owned route once before rerender and never sends draft prompt or source overrides", async context => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const panel = await workbench(context, { async post(url, options, projection) { await pending; return Response.json({ ...projection, phase: "queued" }); } });
  const button = renderedButton(panel.render(), "Generate option");
  button.props.onClick(); button.props.onClick();
  assert.equal(panel.requests.filter(request => request.options.method === "POST").length, 1, "one click-in-flight owns Look admission");
  release(); await tick(); await tick();
  assert.deepEqual(panel.requests[1], { url: "/api/characters/look-character/looks/look-plan/runs", options: { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" } });
  assert.equal(panel.updates.length, 1);
});

test("Look decisions bind the displayed Run and reading or closing its comparison never adopts", async context => {
  for (const decision of ["use-new", "discard"]) {
    await context.test(decision, async context => {
      const panel = await workbench(context, { phase: "completed" });
      assert.equal(panel.requests.length, 1, "loading comparison is GET only");
      await clickRendered(renderedButton(panel.render(), decision === "use-new" ? "Use New" : "Discard"));
      const request = panel.requests[1];
      assert.equal(request.url, "/api/characters/look-character/looks/look-plan/runs/displayed-look-run/decision");
      assert.deepEqual(JSON.parse(request.options.body), { decision });
      assert.equal(panel.closed(), decision === "use-new" ? 1 : 0);
      assert.equal(panel.updates.length, 1);
    });
  }
  const panel = await workbench(context, { phase: "completed" });
  await clickRendered(renderedButton(panel.render(), "✕"));
  assert.equal(panel.closed(), 1);
  assert.equal(panel.requests.length, 1);
});

test("a stale Look source disables Use New but preserves explicit Discard, and route refusals remain visible", async context => {
  const panel = await workbench(context, { phase: "completed", sourceCurrent: false, post: () => Response.json({ error: "Source changed on the server." }, { status: 409 }) });
  assert.equal(renderedButton(panel.render(), "Use New").props.disabled, true);
  assert.equal(renderedButton(panel.render(), "Discard").props.disabled, false);
  await clickRendered(renderedButton(panel.render(), "Discard"));
  assert.match(renderedText(panel.render()), /Source changed on the server/);
  assert.equal(panel.updates.length, 0);
  assert.equal(panel.closed(), 0);
  await clickRendered(renderedButton(panel.render(), "Discard"));
  assert.equal(panel.requests.filter(request => request.options.method === "POST").length, 2, "a refusal releases the decision control for retry");
});

test("an interrupted Look admission rechecks the durable projection without automatically posting again and releases the action", async context => {
  const panel = await workbench(context, { post() { throw new TypeError("Failed to fetch"); } });
  await clickRendered(renderedButton(panel.render(), "Generate option"));
  assert.deepEqual(panel.requests.map(request => request.options.method ?? "GET"), ["GET", "POST", "GET"]);
  assert.match(renderedText(panel.render()), /Checking whether the Run was admitted/);
  await clickRendered(renderedButton(panel.render(), "Generate option"));
  assert.deepEqual(panel.requests.map(request => request.options.method ?? "GET"), ["GET", "POST", "GET", "POST", "GET"]);
});

test("an in-flight Look decision excludes a second verdict until the first returns", async context => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const panel = await workbench(context, { phase: "completed", async post(url, options, projection) { await pending; return Response.json({ projection: { ...projection, phase: "adopted" } }); } });
  const tree = panel.render();
  renderedButton(tree, "Use New").props.onClick();
  renderedButton(tree, "Discard").props.onClick();
  assert.equal(panel.requests.filter(request => request.options.method === "POST").length, 1, "a displayed candidate receives one pending operator decision");
  release(); await tick(); await tick();
  assert.equal(panel.closed(), 1);
});
