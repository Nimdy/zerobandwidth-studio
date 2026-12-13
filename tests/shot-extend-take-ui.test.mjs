/**
 * "MAKE THIS SHOT LONGER" (2026-12-06). The press is silent where the machine cannot make a longer take; on the Spark
 * it offers the clip's own lengths, says what the press adds and the rough time with the seed it will use, sends
 * exactly the chosen seconds, the words as typed and that seed, and uses or stops a result through its own route.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { shotExtendOptions, shotExtendDefaultOption } = await import("@/lib/projects/shot-extend-take");

const clip = { filename: "walkway_00001_.mp4", subfolder: "video/p", type: "output" };
const shot = (over = {}) => ({ id: "s1", label: "Walkway", prompt: "A figure walks the neon walkway.", seed: 7, clip, clipRunId: "run-take", status: "completed", stage: "done", ...over });
const options = shotExtendOptions({ width: 1920, height: 1088, fps: 24, frames: 135, hasAudio: true });
const candidate = (over = {}) => ({
  id: "c1", instruction: "She keeps walking.", seed: 7, state: "completed", error: null,
  video: { filename: "walkway_ltx_extend_00001_.mp4", subfolder: "video/p", type: "output" }, sourceClip: clip,
  addedSeconds: 5, outputSeconds: 10.625, inUse: false, fromCurrentClip: true, createdAt: "2026-12-06T12:00:00.000Z", ...over,
});
const projection = (over = {}) => ({
  hostRefusal: null, hasClip: true, words: "A figure walks the neon walkway.", clip: { seconds: 5.625, width: 1920, height: 1088, fps: 24 },
  clipRefusal: null, options, suggested: shotExtendDefaultOption(options), busy: false, candidates: [], running: false, ...over,
});

async function panel(context, handler, props = {}) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    return handler(call);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-extend-take"] });
  context.after(() => runtime.dispose());
  const { ShotExtendTake } = await runtime.load("@/components/shot-extend-take");
  const updated = [];
  const draw = () => runtime.render(ShotExtendTake, { projectId: "p", shot: shot(), disabled: false, onShotUpdated: (next) => updated.push(next), ...props });
  const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
  const open = async () => {
    const tree = await settle();
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
    return settle();
  };
  return { draw, settle, open, requests, updated };
}

const byLabel = (tree, label) => renderedNodes(tree, (node) => node.props["aria-label"] === label)[0];

test("the longer-take press stays silent on a machine that cannot make one", async (context) => {
  const client = await panel(context, (call) => {
    assert.equal(`${call.method} ${call.url}`, "GET /api/projects/p/shots/s1/extend");
    return Response.json(projection({ hostRefusal: "\"Make this shot longer\" runs only on the DGX Spark.", options: [], suggested: null, clip: null }));
  });
  const tree = await client.settle();
  assert.equal(tree, null, "nothing renders");
  assert.equal(client.requests.length, 1);
});

test("a shot without a clip asks nothing", async (context) => {
  const client = await panel(context, () => { throw new Error("no request without a clip"); }, { shot: shot({ clip: null }) });
  assert.equal(await client.settle(), null);
  assert.deepEqual(client.requests, []);
});

test("the press offers this clip's lengths, says what it adds with its seed, sends exactly what was chosen, and uses a finished result", async (context) => {
  const finished = candidate();
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection());
    if (call.url === "/api/projects/p/shots/s1/extend") return Response.json(projection({ candidates: [finished] }), { status: 202 });
    if (call.url === "/api/projects/p/shots/s1/extend/c1") return Response.json({ ...projection({ candidates: [{ ...finished, inUse: true }] }), shot: shot({ clip: finished.video, clipRunId: "c1" }) });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.open();
  assert.deepEqual(
    renderedNodes(byLabel(tree, "How much longer"), (node) => node.type === "option").map((node) => Number(node.props.value)),
    options.map((option) => option.seconds),
    "only the lengths this clip allows",
  );
  assert.equal(byLabel(tree, "How much longer").props.value, "5", "about five seconds first");
  assert.equal(byLabel(tree, "What happens in the new seconds").props.value, "A figure walks the neon walkway.", "the shot's own words to start");

  const ten = options.find((option) => option.seconds === 10);
  await byLabel(tree, "How much longer").props.onChange({ target: { value: "10" } });
  const typed = "  She keeps walking to the door, and stops.\n";
  await byLabel(tree, "What happens in the new seconds").props.onChange({ target: { value: typed } });
  tree = client.draw();
  const words = renderedText(renderedNodes(tree, (node) => node.props["data-shot-extend-words"] !== undefined)[0]).replace(/\s+/g, " ").replace(/ \./g, ".").trim();
  assert.match(words, new RegExp(`^Adds 10 s that carry on from the end of this clip, so the take becomes ${Number(ten.outputSeconds.toFixed(1))} s\\. About ${ten.minutes} min to render\\. Seed \\d+\\.$`));
  const seed = Number(/Seed (\d+)\./.exec(words)[1]);

  await clickRendered(renderedButton(tree, "Make this shot longer · +10 s"));
  const run = client.requests.find((r) => r.method === "POST" && r.url === "/api/projects/p/shots/s1/extend");
  assert.deepEqual(run.body, { extendSeconds: 10, instruction: typed, seed }, "the chosen seconds, the words exactly as typed, the seed shown");

  tree = client.draw();
  assert.match(renderedText(tree), /\+5 s\s+·\s+10\.6 s in all/);
  await clickRendered(renderedButton(tree, "Use as the shot's take"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/extend/c1", method: "POST", body: { op: "use" } });
  assert.deepEqual(client.updated.at(-1).clip, finished.video, "the shot receives its new take");
  tree = client.draw();
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Use as the shot's take").length, 0, "a take in use offers no Use");
  assert.match(renderedText(tree), /finished\s+·[^]*the shot's take/);
});

test("a clip that cannot be made longer says why with no press; a running take holds the press and can be stopped", async (context) => {
  const refused = await panel(context, () => Response.json(projection({ clipRefusal: "This take is already 18.1 s at 1920x1088.", options: [], suggested: null })));
  let tree = await refused.open();
  assert.match(renderedText(tree), /This take is already 18\.1 s/);
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^Make this shot longer ·/.test(renderedText(node).trim())).length, 0);

  const running = candidate({ id: "c2", state: "rendering", video: null });
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection({ candidates: [running], running: true }));
    if (call.url === "/api/projects/p/shots/s1/extend/c2") return Response.json(projection({ candidates: [{ ...running, state: "stopped" }] }));
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  tree = await client.open();
  assert.equal(byLabel(tree, "How much longer").props.disabled, true, "one longer take at a time on a shot");
  assert.equal(renderedButton(tree, "Make this shot longer · +5 s").props.disabled, true);
  await clickRendered(renderedButton(tree, "Stop"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots/s1/extend/c2", method: "POST", body: { op: "stop" } });
});
