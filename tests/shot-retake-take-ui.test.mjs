/**
 * "RETAKE A STRETCH" (2026-12-08). The panel is silent where the machine cannot retake; on the Spark it offers the
 * take's own stretches on its frame grid, a fix with the shot's own words shown and not edited, or (to the end) the
 * artist's words, says what the press redraws and the rough time with the seed it will use, sends exactly the chosen
 * stretch, the words and that seed, draws a new seed for the next attempt, and uses, stops or discards a result through
 * its own route. Its props are ShotExtendTake's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const clip = { filename: "walkway_00001_.mp4", subfolder: "video/p", type: "output" };
const WORDS = "A figure walks the neon walkway.";
const shot = (over = {}) => ({ id: "s1", label: "Walkway", prompt: WORDS, seed: 7, clip, clipRunId: "run-take", status: "completed", stage: "done", ...over });
const facts = { width: 1920, height: 1088, fps: 24, frames: 121, hasAudio: true, seconds: 121 / 24 };
const candidate = (over = {}) => ({
  id: "c1", instruction: WORDS, seed: 7, state: "completed", error: null,
  video: { filename: "walkway_ltx_retake_00001_.mp4", subfolder: "video/p", type: "output" }, sourceClip: clip,
  intent: "fix", startSeconds: 1.375, endSeconds: 3.375, inUse: false, fromCurrentClip: true, createdAt: "2026-12-08T12:00:00.000Z", ...over,
});
const projection = (over = {}) => ({
  hostRefusal: null, hasClip: true, words: WORDS, clip: facts, clipRefusal: null, minutes: 5, busy: false, candidates: [], running: false, ...over,
});

async function panel(context, handler, props = {}) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    return handler(call);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-retake-take"] });
  context.after(() => runtime.dispose());
  const { ShotRetakeTake } = await runtime.load("@/components/shot-retake-take");
  const updated = [];
  const draw = () => runtime.render(ShotRetakeTake, { projectId: "p", shot: shot(), number: 1, disabled: false, onShotUpdated: (next) => updated.push(next), ...props });
  const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
  const open = async () => {
    const tree = await settle();
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
    return settle();
  };
  return { draw, settle, open, requests, updated };
}

const byLabel = (tree, label) => renderedNodes(tree, (node) => node.props["aria-label"] === label)[0];
const optionValues = (node) => renderedNodes(node, (child) => child.type === "option").map((child) => Number(child.props.value));
const flat = (node) => renderedText(node).replace(/\s+/g, " ").replace(/ \./g, ".").trim();

test("the retake panel stays silent on a machine that cannot retake", async (context) => {
  const client = await panel(context, (call) => {
    assert.equal(`${call.method} ${call.url}`, "GET /api/projects/p/shots/s1/retake");
    return Response.json(projection({ hostRefusal: "\"Retake a stretch\" runs only on the DGX Spark.", clip: null, minutes: null }));
  });
  assert.equal(await client.settle(), null, "nothing renders");
  assert.equal(client.requests.length, 1);
});

test("a shot without a clip asks nothing", async (context) => {
  const client = await panel(context, () => { throw new Error("no request without a clip"); }, { shot: shot({ clip: null }) });
  assert.equal(await client.settle(), null);
  assert.deepEqual(client.requests, []);
});

test("a fix offers the take's inner stretches with the shot's own words, sends exactly the chosen stretch and seed, draws a new seed, and uses a finished result", async (context) => {
  const finished = candidate();
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection());
    if (call.url === "/api/projects/p/shots/s1/retake") return Response.json(projection({ candidates: [finished] }), { status: 202 });
    if (call.url === "/api/projects/p/shots/s1/retake/c1") return Response.json({ ...projection({ candidates: [{ ...finished, inUse: true }] }), shot: shot({ clip: finished.video, clipRunId: "c1" }) });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.open();
  assert.equal(byLabel(tree, "Stretch starts at").props.value, "1.375", "2 s about the middle first");
  assert.equal(optionValues(byLabel(tree, "Stretch starts at"))[0], 0.0417, "never the first frame");
  assert.deepEqual(optionValues(byLabel(tree, "Stretch ends at")), [3.375, 3.7083, 4.0417, 4.375, 4.7083], "inner ends only");
  assert.equal(byLabel(tree, "What happens to the end"), undefined, "a fix has no words to edit");
  assert.equal(flat(renderedNodes(tree, (node) => node.props["data-shot-retake-shot-words"] !== undefined)[0]), WORDS);

  await byLabel(tree, "Stretch starts at").props.onChange({ target: { value: "1.0417" } });
  tree = client.draw();
  await byLabel(tree, "Stretch ends at").props.onChange({ target: { value: "3.7083" } });
  tree = client.draw();
  const words = flat(renderedNodes(tree, (node) => node.props["data-shot-retake-words"] !== undefined)[0]);
  assert.match(words, /^Redraws the pictures from 1\.04 s to 3\.71 s \(frames 25-88\) with the shot's own words, keeping its action; what comes before and after is kept, and the sound stays the take's own\. About 5 min to render\. Seed \d+\.$/);
  const seed = Number(/Seed (\d+)\./.exec(words)[1]);

  await clickRendered(renderedButton(tree, "Retake 1.04 s–3.71 s"));
  const run = client.requests.find((r) => r.method === "POST" && r.url === "/api/projects/p/shots/s1/retake");
  assert.deepEqual(run.body, { intent: "fix", startSeconds: 1.0417, endSeconds: 3.7083, instruction: WORDS, seed }, "the chosen stretch, the shot's words, the seed shown");

  tree = client.draw();
  const next = Number(/Seed (\d+)\./.exec(flat(renderedNodes(tree, (node) => node.props["data-shot-retake-words"] !== undefined)[0]))[1]);
  assert.notEqual(next, seed, "the next attempt shows a new seed");
  assert.match(renderedText(tree), /1\.38 s to 3\.38 s/);
  await clickRendered(renderedButton(tree, "Use as the shot's take"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/retake/c1", method: "POST", body: { op: "use" } });
  assert.deepEqual(client.updated.at(-1).clip, finished.video, "the shot receives its new take");
  assert.match(flat(renderedNodes(client.draw(), (node) => node.props["data-shot-retake-notice"] !== undefined)[0]), /take now\. Your cut still plays the one before until you put it in: Review update/, "says where the cut takes it");
  tree = client.draw();
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^(Use as the shot's take|Discard)$/.test(renderedText(node).trim())).length, 0, "a take in use offers neither Use nor Discard");
});

test("to the end, the words start as the shot's own and are sent exactly as typed, with no end in the request", async (context) => {
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection());
    if (call.url === "/api/projects/p/shots/s1/retake") return Response.json(projection(), { status: 202 });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.open();
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props.role === "switch")[0]);
  tree = client.draw();
  assert.equal(byLabel(tree, "Stretch starts at").props.value, "3.0417");
  assert.deepEqual(optionValues(byLabel(tree, "Stretch ends at")), [5.0417], "the take's end only");
  assert.equal(byLabel(tree, "Stretch ends at").props.disabled, true);
  assert.equal(byLabel(tree, "What happens to the end").props.value, WORDS, "the shot's own words to start");
  const typed = "  She stops and turns to face the city.\n";
  await byLabel(tree, "What happens to the end").props.onChange({ target: { value: typed } });
  tree = client.draw();
  const words = flat(renderedNodes(tree, (node) => node.props["data-shot-retake-words"] !== undefined)[0]);
  assert.match(words, /from 3\.04 s to the end \(frames 73-120\) following these words/);
  const seed = Number(/Seed (\d+)\./.exec(words)[1]);
  await clickRendered(renderedButton(tree, "Redo the end · from 3.04 s"));
  assert.deepEqual(client.requests.at(-1).body, { intent: "end", startSeconds: 3.0417, instruction: typed, seed });
});

test("a take that cannot be retaken says why with no press; a running retake holds the press and can be stopped; a failed one can be discarded", async (context) => {
  const refused = await panel(context, () => Response.json(projection({ clipRefusal: "This take has 120 frames.", minutes: null })));
  let tree = await refused.open();
  assert.match(renderedText(tree), /This take has 120 frames/);
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^(Retake \d|Redo the end)/.test(renderedText(node).trim())).length, 0, "the header aside, no press");

  const running = candidate({ id: "c2", state: "rendering", video: null });
  const failed = candidate({ id: "c3", state: "failed", video: null, error: "The guardian refused the load." });
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection({ candidates: [running, failed], running: true }));
    if (call.url === "/api/projects/p/shots/s1/retake/c2") return Response.json(projection({ candidates: [{ ...running, state: "stopped" }, failed] }));
    if (call.url === "/api/projects/p/shots/s1/retake/c3") return Response.json(projection({ candidates: [{ ...running, state: "stopped" }] }));
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  tree = await client.open();
  assert.equal(byLabel(tree, "Stretch starts at").props.disabled, true, "one retake at a time on a shot");
  assert.equal(renderedButton(tree, "Retake 1.38 s–3.38 s").props.disabled, true);
  await clickRendered(renderedButton(tree, "Stop"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/retake/c2", method: "POST", body: { op: "stop" } });
  tree = client.draw();
  const discards = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Discard");
  await clickRendered(discards.at(-1));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/retake/c3", method: "POST", body: { op: "discard" } });
});

test("a retake in line or drawing shows live with the panel closed (place in line, then the render with Stop), and the panel opens on the result", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  let state = "queued";
  const client = await panel(context, (call) => {
    if (call.method === "GET") {
      const now = candidate({ id: "c9", state, seed: 481516, intent: "end", startSeconds: 2.375, endSeconds: 5.0417, video: state === "completed" ? candidate().video : null });
      return Response.json(projection({ candidates: [now], running: state !== "completed" }));
    }
    if (call.url === "/api/projects/p/shots/s1/retake/c9") {
      assert.deepEqual(call.body, { op: "stop" });
      return Response.json(projection({ candidates: [candidate({ id: "c9", state: "stopped", video: null })] }));
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  }, { shot: shot({ index: 12 }), number: 12 });
  const live = (tree) => renderedNodes(tree, (node) => node.props["data-shot-retake-live"] !== undefined)[0];

  let tree = await client.settle();
  assert.equal(renderedNodes(tree, (node) => node.props["aria-expanded"] === true).length, 0, "the panel is closed");
  assert.equal(live(tree).props["data-shot-retake-live"], "queued");
  assert.match(flat(live(tree)), /Retaking Shot 12 · The end from .*seed 481516/);
  assert.match(flat(live(tree)), /In line for the GPU: .*about 5 min/);

  state = "rendering";
  context.mock.timers.tick(5_000);
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  tree = await client.settle();
  assert.equal(live(tree).props["data-shot-retake-live"], "rendering");
  const progress = renderedNodes(live(tree), (node) => node.props.component === "@/components/render-progress:RenderProgress")[0];
  assert.ok(progress, "the live render draws in the panel");
  assert.equal(progress.props.aspect, 1920 / 1088, "in the clip's shape");

  state = "completed";
  context.mock.timers.tick(5_000);
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  tree = await client.settle();
  assert.equal(live(tree), undefined, "nothing live once it lands");
  assert.equal(renderedNodes(tree, (node) => node.props["aria-expanded"] === true).length, 1, "the panel opens on the result");
  assert.equal(renderedNodes(tree, (node) => node.type === "video" && node.props["aria-label"] === undefined).length, 1, "one retake to watch beside the take");
});

test("Stop on the live render stops that retake through its own route", async (context) => {
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection({ candidates: [candidate({ id: "c9", state: "rendering", video: null })], running: true }));
    if (call.url === "/api/projects/p/shots/s1/retake/c9") {
      assert.deepEqual(call.body, { op: "stop" });
      return Response.json(projection({ candidates: [candidate({ id: "c9", state: "stopped", video: null })] }));
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  const tree = await client.settle();
  const progress = renderedNodes(tree, (node) => node.props.component === "@/components/render-progress:RenderProgress")[0];
  progress.props.onStop();
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  await client.settle();
  assert.equal(client.requests.filter((call) => call.method === "POST").length, 1);
});

test("finished retakes of this take that nobody has used open the panel on arrival; used or older ones leave it closed", async (context) => {
  const expanded = (tree) => renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] !== undefined)[0].props["aria-expanded"];
  const unused = await panel(context, () => Response.json(projection({ candidates: [candidate()] })));
  await unused.settle();
  let tree = await unused.settle();
  assert.equal(expanded(tree), true, "a result to watch is shown");
  assert.equal(renderedNodes(tree, (node) => node.type === "video" && node.props["aria-label"] === undefined).length, 1, "one retake to watch beside the take");

  const seen = await panel(context, () => Response.json(projection({ candidates: [candidate({ inUse: true }), candidate({ id: "c2", fromCurrentClip: false })] })));
  await seen.settle();
  tree = await seen.settle();
  assert.equal(expanded(tree), false);
});

test("the take plays in the panel; pausing where it goes wrong and pressing Start here starts the stretch at or before that picture, End here ends a fix after it, and the bar says what is kept", async (context) => {
  const client = await panel(context, () => Response.json(projection()), { shot: shot({ index: 12 }), number: 12 });
  let tree = await client.open();
  const take = byLabel(tree, "Shot 12's take");
  assert.equal(take.type, "video");
  assert.match(take.props.src, /walkway_00001_\.mp4/, "the shot's own take, not a retake");

  take.props.onTimeUpdate({ currentTarget: { currentTime: 2.2 } });
  tree = client.draw();
  const starts = optionValues(byLabel(tree, "Stretch starts at"));
  const expected = starts.filter((value) => value <= 2.2).at(-1);
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).startsWith("Start here"))[0]);
  tree = client.draw();
  assert.equal(Number(byLabel(tree, "Stretch starts at").props.value), expected);

  byLabel(tree, "Shot 12's take").props.onTimeUpdate({ currentTarget: { currentTime: 4.5 } });
  tree = client.draw();
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).startsWith("End here"))[0]);
  tree = client.draw();
  const end = Number(byLabel(tree, "Stretch ends at").props.value);
  assert.ok(end >= 4.5, "the trouble is inside the stretch");
  assert.equal(flat(renderedNodes(tree, (node) => node.props["data-shot-retake-kept"] !== undefined)[0]),
    `Kept: 0 s to ${Number(expected.toFixed(2))} s and ${Number(end.toFixed(2))} s to the end. Redrawn: ${Number(expected.toFixed(2))} s to ${Number(end.toFixed(2))} s.`);
});
