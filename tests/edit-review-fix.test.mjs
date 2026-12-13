/**
 * REVIEW AND FIX (owner, 2026-12-08: "the editor step should be focused on retakes ... and then the editor mode should be
 * the main edit"). The Director's Edit step shows, beside its player, the shot under the playhead and the ways to mend it.
 * New take moves the clip's own seed (never the still's) and makes one admission for that shot; nothing touches the cut.
 * The take stack and Extend are the product's own components; Open in Editor mode hands the cut to the full editor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

async function mount(context, shotPatch = {}) {
  const shot = mkShot({ id: "shot-12", index: 12, label: "She lights the lantern", keyframe: ref("still.png", "output"), clip: ref("take.mp4", "video"), clipRunId: "run-a", durationSeconds: 6, seed: 5, ...shotPatch });
  const project = { ...mkProject([shot]), id: "relay" };
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url: String(url), method, body });
    if (method === "PATCH") return Response.json({ shot: { ...shot, ...body }, project: { ...project, shots: [{ ...shot, ...body }] } });
    if (String(url).endsWith("/shots/render-all")) return Response.json({ phase: "clips", admitted: [{ shotId: shot.id, label: shot.label, runId: "run-b" }], refused: [], project: null });
    throw new Error(`no request expected: ${method} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-review-fix"] });
  context.after(() => runtime.dispose());
  const { EditReviewFix } = await runtime.load("@/components/editor/edit-review-fix");
  const calls = { motion: [], editor: 0, updated: [] };
  const draw = () => runtime.render(EditReviewFix, { project, shot, onProjectUpdated: (next) => calls.updated.push(next), onOpenMotion: (id) => calls.motion.push(id), onOpenEditor: () => { calls.editor++; } });
  return { draw, requests, calls, runtime };
}

test("New take moves the clip's seed and admits that one shot, and says the cut changes only when a take is put in", async (context) => {
  const f = await mount(context);
  /* The film's only Shot is Shot 1, whatever order key it stores (here 12, a key a delete or an older reorder leaves). */
  assert.match(renderedText(f.draw()), /Fix Shot 1\b/);
  assert.equal(f.requests.length, 0, "showing the panel writes nothing");
  await clickRendered(renderedButton(f.draw(), "New take of Shot 1 · GPU"));
  await f.runtime.flushEffects();
  const [patch, admit] = f.requests;
  assert.equal(patch.method, "PATCH");
  assert.equal(patch.url, "/api/projects/relay/shots/shot-12");
  assert.deepEqual(Object.keys(patch.body), ["motionSeed"], "the clip's own seed, never the still's");
  assert.ok(Number.isInteger(patch.body.motionSeed));
  assert.deepEqual([admit.url, admit.body], ["/api/projects/relay/shots/render-all", { phase: "clips", shotIds: ["shot-12"] }]);
  assert.equal(f.requests.length, 2, "one patch, one admission, no edit of the cut");
  assert.match(renderedText(f.draw()), /the bar above offers to put it in your cut/);
});

test("the take stack, Extend, Motion and Editor mode are each one press away", async (context) => {
  const f = await mount(context);
  assert.equal(renderedNodes(f.draw(), (node) => node.props.component === "@/components/shot-extend-take:ShotExtendTake").length, 1, "Make this shot longer");
  assert.equal(renderedNodes(f.draw(), (node) => node.props.component === "@/components/shot-retake-take:ShotRetakeTake").length, 1, "Retake a stretch: a bad hand, a face, or the ending");
  assert.equal(renderedNodes(f.draw(), (node) => node.props.component === "@/components/production/take-stack:ShotTakeStack").length, 0, "the takes start folded");
  await clickRendered(renderedButton(f.draw(), "Show Shot 1's takes"));
  const stack = renderedNodes(f.draw(), (node) => node.props.component === "@/components/production/take-stack:ShotTakeStack");
  assert.equal(stack.length, 1);
  assert.equal(stack[0].props.lens, "motion");
  await clickRendered(renderedButton(f.draw(), "Change its words on Motion"));
  assert.deepEqual(f.calls.motion, ["shot-12"]);
  await clickRendered(renderedButton(f.draw(), "Open in Editor mode"));
  assert.equal(f.calls.editor, 1);
  assert.equal(f.requests.length, 0, "none of these writes");
});

test("a shot on the GPU offers no second take until it lands", async (context) => {
  const f = await mount(context, { status: "rendering" });
  assert.equal(renderedButton(f.draw(), "New take of Shot 1 · GPU").props.disabled, true);
  assert.match(renderedText(f.draw()), /on the GPU or in line/);
});
