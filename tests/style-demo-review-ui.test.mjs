import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const proof = { shipped: "style-examples/proof.jpg" };
const alternate = { filename: "alternate.png", subfolder: "style-library", type: "output" };
const entry = {
  id: "review-style", name: "Reviewed lines", tags: ["Ink"], styleTags: ["fine lines"], note: "",
  motionBias: "", kind: "style", proof, proofPrompt: "saved proof", proofSeed: 7,
  previews: [{ runId: "preview-1", ref: alternate, seed: 8, prompt: "alternate scene", subject: { target: "wide", design: "a garden" } }],
  previewRunId: null, previewError: null, demo: null, behaviour: null, builtin: false, proofStale: false,
};
const initial = { style: entry, run: null, seconds: 16, openings: [{ id: "proof", asset: proof, seed: 7 }, { id: "preview:preview-1", asset: alternate, seed: 8 }] };
const reviewOf = (openingId, motionPrompt) => ({
  styleId: entry.id, openingId, motionPrompt, asset: openingId === "proof" ? proof : alternate,
  seed: openingId === "proof" ? 7 : 8, sha256: "a".repeat(64), byteLength: 123,
  reviewSha256: "b".repeat(64), previousAdmissionId: null, seconds: 16,
  packageId: "ltx25-i2v-two-stage", renderBudgetId: "upscaled-2x", canvasWidth: 960, canvasHeight: 544,
  width: 1920, height: 1088, fps: 24, outputFps: 24, frames: 385,
});
const runOf = (phase, extra = {}) => ({ output: phase === "completed" ? { filename: "completed-demo.mp4", subfolder: "video/style-demos", type: "output" } : null, phase, runId: "demo-run", projectId: "project", shotId: "shot", error: null, adopted: false, seconds: 16, motionPrompt: "The ribbon curls. Camera holds.", review: reviewOf("proof", "The ribbon curls. Camera holds."), ...extra });
const input = (tree, label) => {
  const matches = renderedNodes(tree, (node) => node.props["aria-label"] === label);
  assert.equal(matches.length, 1, label);
  return matches[0];
};
const control = (tree, label) => renderedButton(tree, label);

test("animation review displays the chosen proof, requires exact words, and invalidates approval after either input changes", async (t) => {
  const calls = [], generated = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const body = JSON.parse(init.body); calls.push({ url, method: init.method, body });
    return Response.json({ review: reviewOf(body.openingId, body.motionPrompt) });
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/style-demo-review"] }); t.after(() => runtime.dispose());
  const { StyleDemoReviewPanel } = await runtime.load("@/components/style-demo-review");
  let closed = 0;
  const draw = () => runtime.render(StyleDemoReviewPanel, { entry, state: initial, onClose: () => closed++, onGenerate: async (review) => { generated.push(review); } });
  let tree = draw();
  assert.equal(input(tree, "Animation opening image").props.value, "proof");
  assert.equal(renderedNodes(tree, (node) => node.type === "img")[0].props.src, "/" + proof.shipped);
  assert.equal(input(tree, "Exact animation motion instruction").props.value, "");
  assert.equal(control(tree, "Review image and exact instruction").props.disabled, true);
  assert.equal(control(tree, "Render reviewed 16s animation").props.disabled, true);
  assert.match(renderedText(tree), /Image to video \(I2V\).*16-second/);
  const exact = "  The ribbon circles the fountain.\nCamera tracks left.  ";
  input(tree, "Exact animation motion instruction").props.onChange({ target: { value: exact } });
  await clickRendered(control(draw(), "Review image and exact instruction"));
  assert.deepEqual(calls[0].body, { action: "preview", openingId: "proof", motionPrompt: exact });
  assert.match(renderedText(draw()), /1920.*1088.*24.*16.04\s*s encoded/);
  input(draw(), "Animation opening image").props.onChange({ target: { value: "preview:preview-1" } });
  assert.equal(control(draw(), "Render reviewed 16s animation").props.disabled, true);
  assert.match(renderedNodes(draw(), (node) => node.type === "img")[0].props.src, /alternate.png/);
  await clickRendered(control(draw(), "Review image and exact instruction"));
  input(draw(), "Exact animation motion instruction").props.onChange({ target: { value: exact + " Camera stops." } });
  assert.equal(control(draw(), "Render reviewed 16s animation").props.disabled, true);
  await clickRendered(control(draw(), "Review image and exact instruction"));
  const button = control(draw(), "Render reviewed 16s animation");
  await Promise.all([button.props.onClick(), button.props.onClick()]);
  assert.equal(generated.length, 1, "the actual callback refuses a duplicate click before rerender");
  assert.deepEqual(generated[0], reviewOf("preview:preview-1", exact + " Camera stops."));
  assert.equal(closed, 1);
  assert.equal(calls.every((call) => call.body.action === "preview"), true);
});

test("a refused generation surfaces its reason and clears review without retrying", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url, init) => { const body = JSON.parse(init.body); return Response.json({ review: reviewOf(body.openingId, body.motionPrompt) }); });
  const runtime = await componentRuntime({ clientModules: ["@/components/style-demo-review"] }); t.after(() => runtime.dispose());
  const { StyleDemoReviewPanel } = await runtime.load("@/components/style-demo-review");
  let attempts = 0, closed = 0;
  const draw = () => runtime.render(StyleDemoReviewPanel, { entry, state: initial, onClose: () => closed++, onGenerate: async () => { attempts++; throw new Error("Opening image bytes changed. Review again."); } });
  input(draw(), "Exact animation motion instruction").props.onChange({ target: { value: "Camera holds. The ribbon bends." } });
  await clickRendered(control(draw(), "Review image and exact instruction"));
  await clickRendered(control(draw(), "Render reviewed 16s animation"));
  assert.equal(attempts, 1); assert.equal(closed, 0);
  assert.match(renderedText(draw()), /Opening image bytes changed/);
  assert.equal(control(draw(), "Render reviewed 16s animation").props.disabled, true);
  await clickRendered(control(draw(), "Close animation review")); assert.equal(closed, 1);
});

test("saved motion notes are visible initial author text, and never appended to a previous demo instruction", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/style-demo-review"] }); t.after(() => runtime.dispose());
  const { StyleDemoReviewPanel } = await runtime.load("@/components/style-demo-review");
  const noted = { ...entry, motionBias: "Let the linework flutter." };
  const props = { entry: noted, state: initial, onClose() {}, async onGenerate() {} };
  let tree = runtime.render(StyleDemoReviewPanel, props);
  assert.equal(input(tree, "Exact animation motion instruction").props.value, noted.motionBias);
  assert.match(renderedText(tree), /saved motion note is loaded/);
  runtime.dispose();
  const previous = "The camera stays still. Zero turns.";
  tree = runtime.render(StyleDemoReviewPanel, { ...props, entry: { ...noted, demo: { motionPrompt: previous } } });
  assert.equal(input(tree, "Exact animation motion instruction").props.value, previous);
  assert.match(renderedText(tree), /previous demo’s instruction is loaded/);
  assert.match(renderedText(tree), /Let the linework flutter/);
});

async function playground(t, run = null, allowGenerate = false) {
  const calls = [], timers = new Map(); let timerId = 0;
  let state = { ...initial, run };
  t.mock.method(globalThis, "setInterval", (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; });
  t.mock.method(globalThis, "clearInterval", (id) => timers.delete(id));
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null }; calls.push(call);
    if (url === "/api/gpu/busy") return Response.json({ busy: null });
    if (url === "/api/styles") return Response.json({ styles: [state.style] });
    assert.equal(url, `/api/styles/${entry.id}/demo`);
    if (call.method === "POST" && allowGenerate) {
      if (call.body.action === "preview") return Response.json({ review: reviewOf(call.body.openingId, call.body.motionPrompt) });
      assert.equal(call.body.action, "generate");
      state = { ...state, run: runOf("queued", { review: call.body.review, motionPrompt: call.body.review.motionPrompt }) };
      return Response.json(state);
    }
    if (call.method === "PUT") {
      assert.equal(state.run.phase, "completed");
      state = { ...state, run: { ...state.run, adopted: true }, style: { ...entry, demo: { ref: alternate, motionPrompt: state.run.motionPrompt, seconds: 16, projectId: "project", shotId: "shot" } } };
      return Response.json({ style: state.style });
    }
    assert.equal(call.method, "GET", "opening and recovery must be read-only");
    return Response.json(state);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/style-playground", "@/components/style-demo-review", "@/components/use-media-render-poll"] }); t.after(() => runtime.dispose());
  const { StylePlayground } = await runtime.load("@/components/style-playground");
  const draw = () => runtime.render(StylePlayground, {});
  for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); }
  return { draw, calls, runtime, timers, setRun: (run) => { state = { ...state, run }; } };
}

test("Animate opens image and text review using GET only", async (t) => {
  const { draw, calls } = await playground(t);
  /* A style card is one row per section on the library's grid (2026-09-27): Open and the render lead the last row,
     the rest (Animate among them) are in its More menu. */
  const card = renderedNodes(draw(), (node) => node.type === "li" && node.props["data-row"] === undefined && renderedNodes(node, (child) => child.props["data-row"] === "actions").length === 1)[0];
  assert.deepEqual([card.props.children].flat(Infinity).filter((child) => child && typeof child === "object").map((child) => child.props["data-row"]),
    ["media", "title", "tags", "style-tags", "note", "clip", "range", "actions"]);
  const actions = renderedNodes(card, (node) => node.props["data-row"] === "actions")[0];
  const menu = renderedNodes(actions, (node) => node.props.role === "menu")[0];
  assert.ok(renderedNodes(menu, (node) => node.type === "button" && /Animate/.test(renderedText(node))).length === 1, "Animate is in the card's More menu");
  assert.ok(renderedNodes(actions, (node) => node.type === "button" && renderedText(node).trim() === "Open" && !renderedNodes(menu, (inner) => inner === node).length).length === 1, "Open leads the row");
  await clickRendered(control(draw(), "Animate"));
  assert.match(renderedText(draw()), /Animate\s+Reviewed lines/);
  assert.equal(input(draw(), "Animation opening image").props.value, "proof");
  assert.equal(calls.every((call) => call.method === "GET"), true);
});

test("the reviewed animation button sends exactly the selected image review and author text through the existing client", async (t) => {
  const { draw, calls } = await playground(t, null, true);
  await clickRendered(control(draw(), "Animate"));
  const exact = "Zero turns toward the fountain.\nThe camera tracks right at walking speed.";
  input(draw(), "Animation opening image").props.onChange({ target: { value: "preview:preview-1" } });
  input(draw(), "Exact animation motion instruction").props.onChange({ target: { value: exact } });
  await clickRendered(control(draw(), "Review image and exact instruction"));
  assert.equal(calls.some((call) => call.body?.action === "generate"), false);
  await clickRendered(control(draw(), "Render reviewed 16s animation"));
  assert.deepEqual(calls.filter((call) => call.method === "POST").map((call) => call.body), [
    { action: "preview", openingId: "preview:preview-1", motionPrompt: exact },
    { action: "generate", review: reviewOf("preview:preview-1", exact) },
  ]);
  assert.match(renderedText(draw()), /Animation:\s+queued/);
  assert.equal(control(draw(), "Animating…").props.disabled, true);
});

test("refresh recovers a running demo and polls GET until a terminal failure, with no attachment or new admission", async (t) => {
  const { draw, calls, runtime, timers, setRun } = await playground(t, runOf("rendering"));
  assert.match(renderedText(draw()), /Animation:\s+rendering/);
  assert.equal(control(draw(), "Animating…").props.disabled, true);
  setRun(runOf("failed", { error: "The worker stopped after a guardian refusal." }));
  const poll = [...timers.values()].find((timer) => timer.ms === 3000); assert.ok(poll);
  await poll.fn(); draw(); await runtime.flushEffects();
  assert.match(renderedText(draw()), /Animation:\s+failed/);
  assert.match(renderedText(draw()), /guardian refusal/);
  assert.equal([...timers.values()].some((timer) => timer.ms === 3000), false, "terminal status stops polling");
  assert.equal(calls.every((call) => call.method === "GET"), true);
});

test("refresh recovers a completed demo and only the explicit Use button attaches its exact Run", async (t) => {
  const { draw, calls } = await playground(t, runOf("completed"));
  assert.match(renderedText(draw()), /Animation:\s+completed/);
  assert.equal(calls.every((call) => call.method === "GET"), true);
  const link = renderedNodes(draw(), (node) => node.type === "a" && node.props.href === "/runs/demo-run"); assert.equal(link.length, 1);
  const video = input(draw(), "Completed animation for review");
  assert.match(video.props.src, /completed-demo.mp4/);
  assert.equal(video.props.controls, true);
  await clickRendered(control(draw(), "Use completed demo"));
  assert.deepEqual(calls.filter((call) => call.method !== "GET"), [{ url: `/api/styles/${entry.id}/demo`, method: "PUT", body: { runId: "demo-run" } }]);
  assert.match(renderedText(draw()), /saved as demo/);
  assert.equal(renderedNodes(draw(), (node) => node.type === "button" && renderedText(node) === "Use completed demo").length, 0);
});

test("refresh exposes stopped status and its reason without retrying", async (t) => {
  const { draw, calls, timers } = await playground(t, runOf("stopped", { error: "Stopped by owner." }));
  assert.match(renderedText(draw()), /Animation:\s+stopped/); assert.match(renderedText(draw()), /Stopped by owner/);
  assert.equal([...timers.values()].some((timer) => timer.ms === 3000), false);
  assert.equal(calls.every((call) => call.method === "GET"), true);
});

test("preparation without an admitted Run is recoverable only through a new explicit review", async (t) => {
  const { draw, calls, timers } = await playground(t, runOf("admitting", { runId: null }), true);
  assert.match(renderedText(draw()), /No render Run has been admitted/);
  assert.equal(calls.every((call) => call.method === "GET"), true);
  assert.equal([...timers.values()].some((timer) => timer.ms === 3000), false);
  await clickRendered(control(draw(), "Animate"));
  input(draw(), "Exact animation motion instruction").props.onChange({ target: { value: "The ribbon bends. Camera holds." } });
  assert.equal(control(draw(), "Render reviewed 16s animation").props.disabled, true);
  await clickRendered(control(draw(), "Review image and exact instruction"));
  assert.equal(control(draw(), "Render reviewed 16s animation").props.disabled, false);
  assert.equal(calls.some((call) => call.body?.action === "generate"), false);
});

test("a missing or unloadable completed video is visible and cannot be chosen through the Use control", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/style-demo-review"] }); t.after(() => runtime.dispose());
  const { StyleDemoRunStatus } = await runtime.load("@/components/style-demo-review");
  const props = { run: runOf("completed", { output: null }), busy: false, onAdopt() { assert.fail("unavailable video cannot be chosen"); } };
  const draw = () => runtime.render(StyleDemoRunStatus, props);
  assert.match(renderedText(draw()), /no available clip to review/);
  assert.equal(control(draw(), "Use completed demo").props.disabled, true);
  props.run = runOf("completed");
  input(draw(), "Completed animation for review").props.onError();
  assert.match(renderedText(draw()), /completed clip could not load/);
  assert.equal(control(draw(), "Use completed demo").props.disabled, true);
});

test("changing only the draft axis recomposes shot words into Target in the visible memoized prompt", async (t) => {
  const { draw } = await playground(t);
  await clickRendered(control(draw(), "Edit"));
  const prompt = () => renderedText(renderedNodes(draw(), (node) => node.type === "pre")[0]);
  assert.match(prompt(), /\[Style\]: fine lines/);
  await clickRendered(control(draw(), "How it is shot"));
  assert.match(prompt(), /\[Target\]:[^\n]*Ink, fine lines/);
  assert.doesNotMatch(prompt(), /\[Style\]|\[Tags\]/);
  await clickRendered(control(draw(), "How it is rendered"));
  assert.match(prompt(), /\[Style\]: fine lines/);
});

test("the detail prompt uses the saved shot axis while retaining the authored framing and scene", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/style-detail", "@/components/style-demo-review"] }); t.after(() => runtime.dispose());
  const { StyleDetail } = await runtime.load("@/components/style-detail");
  const shotEntry = { ...entry, kind: "shot", tags: ["Lateral track"], styleTags: ["side-on framing"] };
  const tree = runtime.render(StyleDetail, { entry: shotEntry, available: [shotEntry], busy: false, inFlight: null, onNavigate() {}, onClose() {}, onRender() {}, onAnimate() {}, onAdoptProof() {}, onEdit() {}, async onSave() {} });
  const prompt = renderedText(renderedNodes(tree, (node) => node.type === "pre")[0]);
  assert.match(prompt, /\[Target\]: wide, Lateral track, side-on framing/);
  assert.match(prompt, /\[Design\]: a garden/);
  assert.doesNotMatch(prompt, /\[Style\]|\[Tags\]/);
});

test("the Preview is held in view beside the style form, only as tall as what it holds", async (t) => {
  /* Stretched to the form's height it was an empty box ~700px tall under the picture (2026-09-26 audit, styles-desk). */
  const { draw, runtime } = await playground(t);
  const { STICKY_MEDIA } = await runtime.load("@/components/ui/primitives");
  const preview = renderedNodes(draw(), (node) => node.type === "section" && renderedNodes(node, (child) => typeof child.type === "string" && /^h[1-6]$/.test(child.type) && renderedText(child).trim() === "Preview").length === 1)[0];
  assert.ok(preview, "the Preview section renders");
  for (const cls of STICKY_MEDIA.split(" ")) assert.ok(preview.props.className.split(/\s+/).includes(cls), `the Preview wears ${cls}`);
});
