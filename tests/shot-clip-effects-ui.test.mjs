/**
 * CREATIVE LAB ON THE SHOT CARD (2026-09-14). The panel asks the machine once
 * and stays silent where no effect runs; on the Spark it drafts the chosen
 * effect's instruction from the model card and the shot's words, sends exactly
 * what the artist accepted, holds Run while a draft blank is unfilled, and uses
 * or stops a result through its own route.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { CLIP_EFFECTS } = await import("@/lib/projects/clip-effects");

const clip = { filename: "walkway_00001_.mp4", subfolder: "video/p", type: "output" };
const shot = (over = {}) => ({ id: "s1", label: "Walkway", prompt: "A figure walks the neon walkway.", seed: 7, clip, clipRunId: "run-take", status: "completed", stage: "done", ...over });
const candidate = (over = {}) => ({
  id: "c1", effectId: "deblur", effectLabel: "Deblur", instruction: "DEBLUR a walkway.", seed: 7, state: "completed", error: null,
  video: { filename: "walkway_ltx_effect_deblur_00001_.mp4", subfolder: "video/p", type: "output" }, sourceClip: clip,
  inUse: false, fromCurrentClip: true, shortSide: 544, loraStrength: 1, createdAt: "2026-09-14T12:00:00.000Z", ...over,
});
const projection = (over = {}) => ({ effects: ["deblur", "water-simulation"], scene: "A figure walks the neon walkway.", hasClip: true, candidates: [], running: false, ...over });

async function panel(context, handler, props = {}) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    return handler(call);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-clip-effects"] });
  context.after(() => runtime.dispose());
  const { ShotClipEffects } = await runtime.load("@/components/shot-clip-effects");
  const updated = [];
  const draw = () => runtime.render(ShotClipEffects, { projectId: "p", shot: shot(), disabled: false, onShotUpdated: (next) => updated.push(next), ...props });
  const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
  return { draw, settle, requests, updated };
}

const byLabel = (tree, label) => renderedNodes(tree, (node) => node.props["aria-label"] === label)[0];

test("the Creative Lab panel stays silent on a machine without clip effects", async (context) => {
  const client = await panel(context, (call) => {
    assert.equal(`${call.method} ${call.url}`, "GET /api/clip-effects");
    return Response.json({ effects: [] });
  });
  const tree = await client.settle();
  assert.equal(tree, null, "nothing renders");
  assert.deepEqual(client.requests.map((r) => r.url), ["/api/clip-effects"], "one machine question, no per-shot read");
});

test("the Creative Lab panel drafts from the model card, runs the exact accepted instruction, and uses a finished result", async (context) => {
  const finished = candidate();
  const client = await panel(context, (call) => {
    if (call.url === "/api/clip-effects") return Response.json({ effects: ["deblur", "water-simulation"] });
    if (call.method === "GET") return Response.json(projection());
    if (call.url === "/api/projects/p/shots/s1/clip-effects") return Response.json(projection({ candidates: [finished] }), { status: 202 });
    if (call.url === "/api/projects/p/shots/s1/clip-effects/c1") return Response.json({ ...projection({ candidates: [{ ...finished, inUse: true }] }), shot: shot({ clip: finished.video, clipRunId: "c1" }) });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.settle();
  assert.match(renderedText(tree), /Creative Lab · clip effects/);
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
  tree = await client.settle();
  assert.deepEqual(renderedNodes(byLabel(tree, "Clip effect"), (node) => node.type === "option").map((node) => node.props.value), ["", "deblur", "water-simulation"], "only the effects this machine runs");

  await byLabel(tree, "Clip effect").props.onChange({ target: { value: "deblur" } });
  tree = client.draw();
  const draft = byLabel(tree, "Effect instruction").props.value;
  /*
   * Asserted against the VALUE, not the prose. This used to pin the draft's
   * exact sentence, so improving the wording failed the test rather than the
   * product — and on 2026-09-21 the wording was improved for a measured reason:
   * "no fine detail" is a negation, and at cfg 1 a negation is simply the word,
   * present (§8w). A test that pins copy locks in whichever answer was true the
   * day it was typed, which AGENTS.md records as having protected two real bugs.
   *
   * What the panel must do is show THIS EFFECT'S OWN DRAFT for this scene. That
   * is the behaviour; the sentence is an implementation detail of the registry.
   */
  const deblurEffect = CLIP_EFFECTS.find((effect) => effect.id === "deblur");
  assert.equal(draft, deblurEffect.draft("a figure walks the neon walkway"));
  assert.equal(byLabel(tree, "Effect generation size").props.value, "544", "the clip could not be read here: the model card's trained size");
  const edited = `${draft} The walkway lights stay exactly as they are.`;
  await byLabel(tree, "Effect instruction").props.onChange({ target: { value: edited } });
  tree = client.draw();
  await clickRendered(renderedButton(tree, "Run Deblur"));
  const run = client.requests.find((r) => r.method === "POST" && r.url === "/api/projects/p/shots/s1/clip-effects");
  assert.deepEqual(run.body, { effectId: "deblur", instruction: edited, seed: 7, shortSide: 544, loraStrength: 1 }, "exactly what the artist accepted, nothing added");

  tree = client.draw();
  assert.match(renderedText(tree), /Deblur/);
  await clickRendered(renderedButton(tree, "Use as the shot's clip"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/clip-effects/c1", method: "POST", body: { op: "use" } });
  assert.deepEqual(client.updated.at(-1).clip, finished.video, "the card receives the Shot with its new clip");
  tree = client.draw();
  assert.match(renderedText(tree), /the shot's clip/);
});

test("an unfilled draft blank holds Run and says why; a running result can be stopped", async (context) => {
  const running = candidate({ id: "c2", state: "rendering", video: null });
  const client = await panel(context, (call) => {
    if (call.url === "/api/clip-effects") return Response.json({ effects: ["deblur", "water-simulation"] });
    if (call.method === "GET") return Response.json(projection({ candidates: [running], running: true }));
    if (call.url === "/api/projects/p/shots/s1/clip-effects/c2") return Response.json(projection({ candidates: [{ ...running, state: "stopped" }] }));
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.settle();
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
  tree = await client.settle();
  assert.equal(byLabel(tree, "Clip effect").props.disabled, true, "choosing holds while a result is running on this shot");
  await clickRendered(renderedButton(tree, "Stop"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/clip-effects/c2", method: "POST", body: { op: "stop" } });

  const water = await panel(context, (call) => {
    if (call.url === "/api/clip-effects") return Response.json({ effects: ["water-simulation"] });
    return Response.json(projection({ effects: ["water-simulation"] }));
  });
  tree = await water.settle();
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
  tree = await water.settle();
  await byLabel(tree, "Clip effect").props.onChange({ target: { value: "water-simulation" } });
  tree = water.draw();
  assert.match(byLabel(tree, "Effect instruction").props.value, /ADD WATER \[describe this\]/);
  assert.equal(renderedButton(tree, "Run Add water").props.disabled, true);
  assert.match(renderedText(tree), /Replace\s+\[describe this\]\s*: only you can say what belongs there/);
});

test("a windowed result shows its progress, and a stalled one offers Resume through its route", async (context) => {
  const stalled = candidate({ id: "c3", state: "queued", video: null, windows: { count: 3, completed: 1, current: 2, stalled: true } });
  const client = await panel(context, (call) => {
    if (call.url === "/api/clip-effects") return Response.json({ effects: ["water-simulation"] });
    if (call.method === "GET") return Response.json(projection({ effects: ["water-simulation"], candidates: [stalled], running: true }));
    if (call.url === "/api/projects/p/shots/s1/clip-effects/c3") return Response.json(projection({ candidates: [{ ...stalled, windows: { ...stalled.windows, stalled: false } }], running: true }));
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.settle();
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
  tree = await client.settle();
  assert.match(renderedText(tree), /window 2 of 3 · 1 done/);
  await clickRendered(renderedButton(tree, "Resume"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/clip-effects/c3", method: "POST", body: { op: "resume" } });
  tree = client.draw();
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Resume").length, 0, "no Resume once something drives it");
});

test("an effect starts at the clip's own size, says what comes back, and keeps the artist's own choice", async (context) => {
  const client = await panel(context, (call) => {
    if (call.url === "/api/clip-effects") return Response.json({ effects: ["deblur", "day-to-night"] });
    if (call.method === "GET") return Response.json(projection({ effects: ["deblur", "day-to-night"], clipSize: { width: 1216, height: 704, frames: 65 } }));
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.settle();
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
  tree = await client.settle();
  const note = (drawn) => renderedText(renderedNodes(drawn, (node) => node.props["data-clip-effect-size-note"] !== undefined)[0]);
  await byLabel(tree, "Clip effect").props.onChange({ target: { value: "day-to-night" } });
  tree = client.draw();
  assert.equal(byLabel(tree, "Effect generation size").props.value, "704");
  assert.match(note(tree), /1216x704/);
  assert.match(note(tree), /about 2 to 5 min/);
  await byLabel(tree, "Effect generation size").props.onChange({ target: { value: "448" } });
  tree = client.draw();
  assert.equal(byLabel(tree, "Effect generation size").props.value, "448", "the artist's choice stands");
  assert.match(note(tree), /768x448.*softer/);
  await byLabel(tree, "Clip effect").props.onChange({ target: { value: "deblur" } });
  assert.equal(byLabel(client.draw(), "Effect generation size").props.value, "704", "another effect starts at the clip's size again");
});
