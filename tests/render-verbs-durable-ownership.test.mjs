import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { artistDirection } from "./artist-direction-fixture.mjs";
import { renderVerbInFlight } from "@/components/render-verbs-watch";
import { guidedState } from "@/lib/projects/guided-script";

const ref = filename => ({ filename, subfolder: "fixture", type: "output" });
const verbs = run => ({ busy: null, watch: null, landed: 0, failed: [], refused: [], summary: null, run });
function owned(status, phase = "clips", extra = {}) {
  return { ...mkShot({ id: "owned", index: 1, status, stage: phase === "clips" ? "clip" : "keyframe", keyframe: phase === "clips" ? ref("still.png") : null, clip: null }), promptId: "durable-run", ...extra };
}
function button(tree, phase) {
  const prefix = phase === "clips" ? "Animate all" : "Generate all stills";
  const found = renderedNodes(tree, n => n.type === "button" && renderedText(n).trim().startsWith(prefix));
  assert.equal(found.length, 1); return found[0];
}

async function queue(t, project, extra = {}) {
  const runtime = await componentRuntime({ clientModules: ["@/components/project-render-queue"], ...extra });
  t.after(() => runtime.dispose());
  const { ProjectRenderQueue } = await runtime.load("@/components/project-render-queue");
  const calls = [];
  const props = { project, onProjectUpdated() {}, controller: verbs(async (...args) => { calls.push(args); return { admitted: 0, refused: [] }; }) };
  return { runtime, calls, props, draw: () => runtime.render(ProjectRenderQueue, props) };
}

test("fresh render controls recognize saved queued and rendering ownership without a local watch", async parent => {
  for (const status of ["queued", "rendering"]) for (const phase of ["keyframes", "clips"]) {
    await parent.test(`${status} ${phase}`, async t => {
      const page = await queue(t, mkProject([owned(status, phase)]));
      const tree = page.draw();
      assert.equal(button(tree, phase).props.disabled, true, "a reload must not offer the same already-owned render");
      assert.match(renderedText(tree), /queued|rendering|in progress/i, "saved ownership is visible without inventing a local watch");
      assert.doesNotMatch(renderedText(tree), /every shot moves/, "pending motion is not completed motion");
      assert.deepEqual(page.calls, []);
    });
  }
});

test("render controls offer only idle missing artifacts when another Shot is owned", async t => {
  const ready = mkShot({ id: "ready", index: 2, status: "completed", keyframe: ref("ready.png"), clip: null });
  const page = await queue(t, mkProject([owned("queued"), ready]));
  assert.equal(button(page.draw(), "clips").props.disabled, false);
  await clickRendered(button(page.draw(), "clips"));
  assert.deepEqual(page.calls, [["clips", ["ready"]]], "bulk action scopes the existing verb to unowned eligible Shots");
});

/*
 * A FRESHLY BUILT FILM (owner, 2026-11-18): seventeen shots, none reviewed. The bright "Generate all stills (17)" queued
 * nothing and listed seventeen "Review and accept this Shot's still direction before rendering." The verb now asks the
 * server only for what it will queue, and the deck's press for the rest opens one shot's review.
 */
const reviewButtons = tree => renderedNodes(tree, n => n.type === "button" && /^Review /.test(renderedText(n).trim()));
const words = node => renderedText(node).replace(/\s+/g, " ").trim();
test("the stills deck queues only reviewed stills and sends the rest to their own shot's review", async t => {
  const fresh = [1, 2, 3].map(index => mkShot({ id: `s${index}`, index }));
  const none = await queue(t, mkProject(fresh));
  const opened = [];
  Object.assign(none.props, { selectedShotId: "s2", onReview: id => opened.push(id) });
  let tree = none.draw();
  assert.equal(button(tree, "keyframes").props.disabled, true, "nothing reviewed: nothing the server would queue");
  assert.equal(words(button(tree, "keyframes")), "Generate all stills");
  assert.equal(reviewButtons(tree).length, 1);
  assert.equal(words(reviewButtons(tree)[0]), "Review this still", "the shot open beside the deck is offered first");
  const lit = node => /(?:^|\s)bg-accent(?:\s|$)/.test(node.props.className ?? "");
  assert.ok(lit(reviewButtons(tree)[0]) && !lit(button(tree, "keyframes")), "with nothing to generate, the review is the lit press");
  assert.match(renderedText(tree), /reviewed once before it renders/);
  await clickRendered(reviewButtons(tree)[0]);
  assert.deepEqual(opened, ["s2"]);
  assert.deepEqual(none.calls, []);

  const one = await queue(t, mkProject([{ ...fresh[0], stillDirection: artistDirection() }, fresh[1], fresh[2]]));
  Object.assign(one.props, { selectedShotId: "s1", onReview() {} });
  tree = one.draw();
  assert.equal(words(button(tree, "keyframes")), "Generate all stills (1 reviewed)");
  assert.ok(lit(button(tree, "keyframes")) && !lit(reviewButtons(tree)[0]), "with a reviewed still, generating is the lit press");
  assert.equal(words(reviewButtons(tree)[0]), "Review shot 2's still", "the open shot is reviewed, so the first waiting one is offered");
  assert.match(renderedText(tree), /2 of 3 stills still wait for that review/);
  await clickRendered(button(one.draw(), "keyframes"));
  assert.deepEqual(one.calls, [["keyframes", ["s1"]]], "only the reviewed still is requested");
});

test("unnamed, the stills verb requests only reviewed stills, and with none reviewed sends nothing and says why", async t => {
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { useRenderVerbs } = await runtime.load("@/components/use-render-verbs");
  let project = mkProject([mkShot({ id: "a", index: 1 }), { ...mkShot({ id: "b", index: 2 }), stillDirection: artistDirection() }]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => { requests.push(JSON.parse(options.body)); return Response.json({ admitted: [], refused: [], project }); });
  let controller;
  function Probe() { controller = useRenderVerbs({ project, onProjectUpdated() {} }); return null; }
  runtime.render(Probe, {}); await controller.run("keyframes");
  assert.deepEqual(requests, [{ phase: "keyframes", shotIds: ["b"] }]);
  project = mkProject([mkShot({ id: "a", index: 1 })]); runtime.render(Probe, {});
  assert.deepEqual(await controller.run("keyframes"), { admitted: 0, refused: [] });
  assert.equal(requests.length, 1, "nothing reviewed: no request");
  runtime.render(Probe, {});
  assert.match(controller.summary, /No still is reviewed yet/);
  await controller.run("keyframes", ["a"]);
  assert.deepEqual(requests[1], { phase: "keyframes", shotIds: ["a"] }, "a named shot is still sent, and the server's refusal says why");
});

test("the Director offers Generate all stills only for what it can queue", () => {
  const stills = project => guidedState(project, []).stages.find(stage => stage.id === "stills");
  assert.ok(!stills(mkProject([mkShot({ id: "a", index: 1 })])).options.some(option => option.id === "stills:all"));
  const one = stills(mkProject([mkShot({ id: "a", index: 1 }), { ...mkShot({ id: "b", index: 2 }), stillDirection: artistDirection() }]));
  assert.equal(one.options.find(option => option.id === "stills:all")?.label, "Generate all stills (1)");
});

test("durable ownership wins over absent or already-landed local watch media", () => {
  for (const status of ["queued", "rendering"]) {
    const project = mkProject([owned(status, "clips", { clip: ref("prior.mp4") })]);
    assert.equal(renderVerbInFlight(project, null, "owned"), true);
    const watch = { phase: "clips", shotIds: ["owned"], before: { owned: null }, startedAt: 0 };
    assert.equal(renderVerbInFlight(project, watch, "owned"), true, "retained prior take does not settle the current Run");
  }
  for (const status of ["failed", "completed", "approved"]) {
    assert.equal(renderVerbInFlight(mkProject([owned(status)]), null, "owned"), false, "terminal state does not acquire ownership from a stale prompt ID");
  }
});

test("Guided render chips exclude saved ownership and Cut promises the implemented review tools", () => {
  const state = guidedState(mkProject([owned("queued"), owned("rendering", "keyframes", { id: "still" })]), []);
  assert.ok(state.stages.every(stage => stage.options.every(option => !["motion:all", "stills:all"].includes(option.id))));
  const cut = state.stages.find(stage => stage.id === "cut").say.join(" ");
  assert.doesNotMatch(cut, /\btrim\b/i);
  assert.match(cut, /review|retake/i); assert.match(cut, /reorder/i);
});

test("Guided visual-piece type does not promise muted clip audio before or after its length is set", () => {
  for (const targetDurationSeconds of [null, 10]) {
    const stage = guidedState(mkProject([], { kind: "visual", targetDurationSeconds }), []).stages.find(stage => stage.id === "song");
    const words = [stage.say.join(" "), stage.did, ...stage.options.map(option => option.label)].join(" ");
    assert.match(words, /visual piece/i); assert.doesNotMatch(words, /silent piece/i);
  }
});

test("Guided motion preserves the same saved ownership without a local watch", async t => {
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { GuidedTable } = await runtime.load("@/components/guided/guided-table");
  const project = mkProject([owned("queued")]);
  const tree = runtime.render(GuidedTable, { stage: { table: "animate" }, project, renderVerbs: verbs(() => assert.fail("No render requested")), onProjectUpdated() {}, onOpenWorkshop() {} });
  const animate = renderedNodes(tree, n => n.type === "button" && renderedText(n).trim() === "Animate");
  assert.equal(animate.length, 1); assert.equal(animate[0].props.disabled, true);
  assert.match(renderedText(tree), /animating|queued/i);
  assert.doesNotMatch(renderedText(tree), /not animated/);
});

test("remounted render controller refreshes a saved owned Shot until terminal adoption", async t => {
  const timers = [], cleared = [], requests = [];
  t.mock.method(globalThis, "setInterval", (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; });
  t.mock.method(globalThis, "clearInterval", timer => { cleared.push(timer); });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true }); t.after(() => runtime.dispose());
  const { useRenderVerbs } = await runtime.load("@/components/use-render-verbs");
  const before = mkProject([owned("queued")]);
  const after = { ...before, shots: [owned("completed", "clips", { promptId: null, stage: "done", clip: ref("completed.mp4") })] };
  let project = before;
  t.mock.method(globalThis, "fetch", async (url, options) => { requests.push({ url, options }); return Response.json({ project: after }); });
  function Probe() { useRenderVerbs({ project, onProjectUpdated: next => { project = next; } }); return null; }
  runtime.render(Probe, {}); await runtime.flushEffects();
  assert.equal(timers.length, 1, "saved active work resumes project polling without pressing a render button");
  timers[0].fn(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(project, JSON.parse(JSON.stringify(after)));
  assert.deepEqual(requests.map(({ url, options }) => ({ url, method: options?.method ?? "GET" })), [{ url: `/api/projects/${before.id}`, method: "GET" }]);
  runtime.render(Probe, {}); await runtime.flushEffects();
  assert.deepEqual(cleared, [timers[0]], "terminal adoption ends the restored watch polling");
});

test("render controller admits a refreshed project only against its observed baseline and serializes reads", async t => {
  const timers = [], pending = [], updates = [];
  t.mock.method(globalThis, "setInterval", fn => { timers.push(fn); return fn; });
  t.mock.method(globalThis, "clearInterval", () => {});
  t.mock.method(globalThis, "fetch", () => new Promise(resolve => pending.push(resolve)));
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true }); t.after(() => runtime.dispose());
  const { useRenderVerbs } = await runtime.load("@/components/use-render-verbs");
  let project = mkProject([owned("rendering")]);
  function Probe() { useRenderVerbs({ project, onProjectUpdated: (...args) => updates.push(args) }); return null; }
  const draw = async () => { runtime.render(Probe, {}); await runtime.flushEffects(); };
  const settle = async (index, response) => { pending[index](Response.json({ project: response })); await new Promise(resolve => setImmediate(resolve)); };
  await draw();
  const earlier = project;
  timers[0](); timers[0]();
  assert.equal(pending.length, 1, "a slow read cannot overlap another read from this controller");
  project = { ...project, shots: [owned("rendering", "clips", { promptId: "new-run" })] };
  await draw(); await settle(0, earlier);
  assert.deepEqual(updates, [], "legacy single-argument callbacks must also be protected from a superseded read");
  timers[0]();
  const reclaimed = { ...project, shots: [{ ...project.shots[0], status: "queued" }] };
  await settle(1, reclaimed);
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0][0], JSON.parse(JSON.stringify(reclaimed)), "a genuinely reclaimed job may return to queued");
  assert.equal(updates[0][1], project, "the exact baseline reaches the parent for its functional commit check");
  timers[0](); await settle(2, { ...project, id: "another-project" });
  assert.equal(updates.length, 1, "a response for another project cannot be accepted");
});

test("the shared Guided verb submits only the eligible displayed Shots and retains explicit retakes", async t => {
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { useRenderVerbs } = await runtime.load("@/components/use-render-verbs");
  const ready = mkShot({ id: "ready", index: 2, status: "completed", keyframe: ref("ready.png"), clip: null });
  const prior = mkShot({ id: "retake", index: 3, status: "completed", keyframe: ref("prior.png"), clip: ref("prior.mp4") });
  let project = mkProject([owned("queued"), ready, prior]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return Response.json({ admitted: [], refused: [], project });
  });
  let controller;
  function Probe() { controller = useRenderVerbs({ project, onProjectUpdated() {} }); return null; }
  runtime.render(Probe, {}); await controller.run("clips");
  assert.deepEqual(requests[0], { url: `/api/projects/${project.id}/shots/render-all`, body: { phase: "clips", shotIds: ["ready"] } });
  runtime.render(Probe, {}); await controller.run("clips", ["retake"]);
  assert.equal(requests.length, 2, "an explicit prior take remains a valid retake request");
  assert.deepEqual(requests[1].body, { phase: "clips", shotIds: ["retake"] });
  project = mkProject([owned("queued")]); runtime.render(Probe, {}); await controller.run("clips");
  assert.equal(requests.length, 2, "already-owned work alone makes no duplicate request");
});

test("two immediate render-verb calls submit once and a refused request permits retry", async t => {
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { useRenderVerbs } = await runtime.load("@/components/use-render-verbs");
  const project = mkProject([mkShot({ id: "ready", keyframe: ref("still.png"), clip: null })]);
  const requests = [], finishes = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return new Promise(resolve => finishes.push(resolve));
  });
  let controller;
  function Probe() { controller = useRenderVerbs({ project, onProjectUpdated() {} }); return null; }
  runtime.render(Probe, {});
  const first = controller.run("clips"); const second = controller.run("clips");
  assert.equal(requests.length, 1, "a request owns submission synchronously before React rerenders");
  assert.equal(await second, null);
  finishes[0](Response.json({ error: "Admission temporarily refused" }, { status: 409 }));
  assert.deepEqual(await first, { admitted: 0, refused: ["Admission temporarily refused"] });
  const retry = controller.run("clips"); assert.equal(requests.length, 2, "failure releases only the local request guard");
  assert.deepEqual(requests[1].body, { phase: "clips", shotIds: ["ready"] });
  finishes[1](Response.json({ admitted: [], refused: [], project })); await retry;
});
