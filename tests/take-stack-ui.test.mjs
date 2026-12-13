/**
 * THE DOCK, THE TAKE STACK AND THE COST CHIP ON STILL AND MOTION (spec §1.3, §3, P4).
 *
 * Held here, mounted with HTTP intercepted: the take stack reads the shot's Runs by GET, previews a take without writing,
 * and makes only three writes, each to its owner with its exact body: "Use this take" sends the record's own stamp to
 * restore-take (a refusal is shown in the server's words and nothing else is sent), "Use this still" sends an earlier
 * still's Run to restore-still (P9), "Stop" posts render-stop with no body (a stop requested, or nothing to stop, is said
 * as the server answered). A take only the ledger keeps offers no restore and says why; the take detail lays out by its
 * stack's own width. The dock (a projection of the Board's strip) sizes frames by time,
 * shows the stage's picture, carries the shots the plan does not place, and folds. The cost chip says GPU, count, a
 * clip's length and this machine's measured time for that lane, or that none is measured, and says nothing about time
 * before the telemetry answers; the location studio's words are unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { filmDock } from "@/lib/projects/film-dock";
import { filmTimeline } from "@/lib/projects/film-timeline";
import { measuredRenderTime, renderPressCost, UNMEASURED_TIME } from "@/lib/projects/render-cost";
import { locationQueuePlace, locationViewCost, locationViewTime } from "@/lib/projects/location-view-cost";
import { LEDGER_ONLY_REFUSAL } from "@/lib/projects/take-stack";

const words = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const RUN = (n) => `0000000${n}-0000-4000-8000-00000000000${n}`;
const run = (fields) => ({ status: "succeeded", finishedAt: null, output: null, sha256: null, byteLength: null, seed: null, admittedSeed: null, packageId: null,
  seconds: null, error: null, fromStillSha256: null, receipt: true, ...fields });
const PAST = { clip: ref("past.mp4", "video"), clipRunId: RUN(2), createdAt: "2026-11-18T10:00:00.000Z" };
const shotOf = (fields = {}) => ({ ...mkShot({ id: "s1", index: 1, label: "Arrival", keyframe: ref("still.png", "kf"), clip: ref("now.mp4", "video"), clipRunId: RUN(3), status: "completed", stage: "done" }),
  keyframeRunId: RUN(1), updatedAt: "2026-11-18T12:00:00.000Z", takes: [PAST], ...fields });
const RUNS = [
  run({ runId: RUN(4), kind: "clip", status: "failed", createdAt: "2026-11-18T11:00:00.000Z", error: "The guardian refused." }),
  run({ runId: RUN(3), kind: "clip", createdAt: "2026-11-18T09:30:00.000Z", output: ref("now.mp4", "video"), sha256: "c".repeat(64), seed: 903306090, admittedSeed: 424242, seconds: 6 }),
  run({ runId: RUN(2), kind: "clip", createdAt: "2026-11-18T09:20:00.000Z", output: ref("past.mp4", "video"), sha256: "b".repeat(64), seed: 41, admittedSeed: 41 }),
  run({ runId: RUN(5), kind: "clip", createdAt: "2026-11-18T09:10:00.000Z", output: ref("gone.mp4", "video"), sha256: "e".repeat(64), seed: 31, admittedSeed: 31 }),
  run({ runId: RUN(6), kind: "still", createdAt: "2026-11-18T08:30:00.000Z", output: ref("earlier.png", "kf"), sha256: "a".repeat(64), seed: 7, admittedSeed: 7 }),
  run({ runId: RUN(1), kind: "still", createdAt: "2026-11-18T09:00:00.000Z", output: ref("still.png", "kf"), sha256: "d".repeat(64), seed: 8, admittedSeed: 8 }),
];

/** The take stack, mounted, with every request recorded and answered by `answer`. */
async function mountStack(t, { lens = "motion", shot = shotOf(), answer } = {}) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const call = { url: String(url), method: options.method ?? "GET", body: options.body };
    requests.push(call);
    if (call.method === "GET" && call.url.endsWith("/takes")) return Response.json({ runs: RUNS });
    if (answer) return answer(call);
    throw new Error(`no request expected: ${call.method} ${call.url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/production/take-stack"] });
  t.after(() => runtime.dispose());
  const { ShotTakeStack } = await runtime.load("@/components/production/take-stack");
  const updated = [];
  const props = { project: mkProject([shot], { id: "p1" }), shot, lens, onShotUpdated: (next) => updated.push(next) };
  const draw = (next = {}) => runtime.render(ShotTakeStack, { ...props, ...next });
  draw(); await runtime.flushEffects();
  return { requests, updated, draw, runtime, writes: () => requests.filter((call) => call.method !== "GET") };
}
const thumb = (tree, number) => renderedNodes(tree, (node) => node.type === "button" && node.props["data-take"] === number)[0];
const button = (tree, label) => renderedNodes(tree, (node) => node.type === "button" && words(node).endsWith(label))[0];

test("the take stack reads the shot's clips from its Runs, newest first, with their marks, and previewing one writes nothing", async (t) => {
  const { requests, draw, writes } = await mountStack(t);
  assert.deepEqual(requests.map((call) => `${call.method} ${call.url}`), ["GET /api/projects/p1/shots/s1/takes"]);
  const tree = draw();
  const takes = renderedNodes(tree, (node) => node.type === "button" && node.props["data-take"] !== undefined);
  assert.deepEqual(takes.map((node) => [node.props["data-take"], node.props["data-take-mark"]]), [[4, "failed"], [3, "selected"], [2, "kept"], [1, "kept"]]);
  assert.match(takes[1].props.title, /t3 · the shot's take · re-drawn by the QA gate with a new seed/);
  assert.match(takes[0].props.title, /The guardian refused/);
  await clickRendered(thumb(tree, 1));
  const preview = renderedNodes(draw(), (node) => node.props["data-take-detail"] === 1)[0];
  assert.match(words(preview), /seed 31/);
  assert.match(words(preview), new RegExp(LEDGER_ONLY_REFUSAL.slice(0, 40)), "a take only the ledger keeps says why it cannot come back");
  assert.equal(button(preview, "Use this take"), undefined);
  assert.deepEqual(writes(), [], "previewing writes nothing");
});

test("Use this take sends the record's own stamp to restore-take and hands back the shot it answers", async (t) => {
  const restored = shotOf({ clip: PAST.clip, clipRunId: PAST.clipRunId, takes: [{ clip: ref("now.mp4", "video"), clipRunId: RUN(3), createdAt: "2026-11-18T12:30:00.000Z" }] });
  const { draw, updated, writes } = await mountStack(t, { answer: (call) => {
    assert.equal(call.url, "/api/projects/p1/shots/s1/restore-take");
    return Response.json({ shot: restored });
  } });
  await clickRendered(thumb(draw(), 2));
  await clickRendered(button(draw(), "Use this take"));
  assert.deepEqual(writes().map((call) => [call.method, call.url, JSON.parse(call.body)]), [["POST", "/api/projects/p1/shots/s1/restore-take", { createdAt: PAST.createdAt }]]);
  assert.deepEqual(updated, [JSON.parse(JSON.stringify(restored))], "the workspace takes the server's shot, nothing made up locally");
  assert.match(words(draw()), /t2 is the shot's take again/);
});

test("a refused restore is shown in the server's words and nothing else is sent", async (t) => {
  const { draw, updated, writes } = await mountStack(t, { answer: () => Response.json({ error: "Wait for the current render to finish." }, { status: 409 }) });
  await clickRendered(thumb(draw(), 2));
  await clickRendered(button(draw(), "Use this take"));
  assert.equal(writes().length, 1);
  assert.deepEqual(updated, []);
  assert.match(words(draw()), /Wait for the current render to finish\./);
});

test("Stop posts render-stop with no body and says what the server answered", async (t) => {
  const rendering = shotOf({ status: "rendering", stage: "clip", promptId: RUN(7) });
  let answer = { stopped: false, stopRequested: true };
  const { draw, writes } = await mountStack(t, { lens: "still", shot: rendering, answer: () => Response.json(answer, { status: 202 }) });
  const live = renderedNodes(draw(), (node) => node.props["data-take-live"] !== undefined)[0];
  assert.ok(live, "a rendering shot says so");
  await clickRendered(button(live, "Stop"));
  assert.deepEqual(writes().map((call) => [call.method, call.url, call.body]), [["POST", "/api/projects/p1/shots/s1/render-stop", undefined]]);
  assert.match(words(draw()), /Stop asked for/);
  answer = { stopped: false, reason: "Nothing rendering for this shot." };
  await clickRendered(button(renderedNodes(draw(), (node) => node.props["data-take-live"] !== undefined)[0], "Stop"));
  assert.match(words(draw()), /Nothing rendering for this shot\./);
});

test("Motion's stack, under a screen that holds Stop, says what is live and offers no second Stop", async (t) => {
  const motion = await mountStack(t, { shot: shotOf({ status: "rendering", stage: "clip", promptId: RUN(7) }) });
  const live = renderedNodes(motion.draw({ offerStop: false }), (node) => node.props["data-take-live"] !== undefined)[0];
  assert.ok(live);
  assert.equal(button(live, "Stop"), undefined);
});

test("Still's stack offers an earlier still back by its Run: Use this still posts that Run to restore-still and takes the shot it answers", async (t) => {
  const restored = shotOf({ keyframe: ref("earlier.png", "kf"), keyframeRunId: RUN(6), clip: null, clipRunId: null, takes: [PAST, { clip: ref("now.mp4", "video"), clipRunId: RUN(3), createdAt: "2026-11-18T12:30:00.000Z" }] });
  const still = await mountStack(t, { lens: "still", answer: (call) => {
    assert.equal(call.url, "/api/projects/p1/shots/s1/restore-still");
    return Response.json({ shot: restored, runId: RUN(6), sha256: "a".repeat(64) });
  } });
  const tree = still.draw();
  assert.equal(tree.props["data-take-stack"], "still");
  assert.deepEqual(renderedNodes(tree, (node) => node.props["data-take"] !== undefined).map((node) => node.props["data-take-mark"]), ["selected", "kept"]);
  await clickRendered(thumb(tree, 1));
  const preview = renderedNodes(still.draw(), (node) => node.props["data-take-detail"] === 1)[0];
  assert.equal(button(preview, "Use this take"), undefined, "a still is not a past clip");
  assert.deepEqual(still.writes(), [], "previewing writes nothing");
  await clickRendered(button(preview, "Use this still"));
  assert.deepEqual(still.writes().map((call) => [call.method, call.url, JSON.parse(call.body)]), [["POST", "/api/projects/p1/shots/s1/restore-still", { runId: RUN(6) }]]);
  assert.deepEqual(still.updated, [JSON.parse(JSON.stringify(restored))], "the workspace takes the server's shot");
  assert.match(words(still.draw()), /t1 is the shot's still again, its bytes checked against its Run/);
});

test("a still restore the server refuses is shown in its words, and the take detail lays out by its stack's room, not the window", async (t) => {
  const still = await mountStack(t, { lens: "still", answer: () => Response.json({ error: "The file on disk is not the still this Run recorded: SHA-256 aaaa… was recorded, bbbb… is on disk. Nothing was changed." }, { status: 422 }) });
  await clickRendered(thumb(still.draw(), 1));
  const preview = renderedNodes(still.draw(), (node) => node.props["data-take-detail"] === 1)[0];
  assert.ok(String(still.draw().props.className).split(/\s+/).includes("@container"), "the stack is the container its detail measures");
  assert.ok(!/\bsm:grid-cols/.test(String(preview.props.className)) && /@lg:grid-cols-/.test(String(preview.props.className)),
    "two columns only where the stack itself is wide; a 280 px column stacks the picture over its facts");
  await clickRendered(button(preview, "Use this still"));
  assert.deepEqual(still.updated, []);
  assert.match(words(still.draw()), /The file on disk is not the still this Run recorded/);
});

test("the dock reads the board's strip at the stage's lens and carries the shots the plan does not place", () => {
  const panel = (id, order, sceneNumber, holdSeconds, art = null) => ({ id, order, sceneNumber, beat: `Beat ${id}`, holdSeconds, art, renderError: null });
  const panels = [panel("x", 0, 1, 2, { ref: ref("x.png"), runId: "r" }), panel("y", 1, 1, 3), panel("z", 2, 2, 4)];
  const shots = [
    { ...mkShot({ id: "sx", index: 1, label: "X", keyframe: ref("sx.png"), clip: ref("sx.mp4") }), storyboardPanelId: "x" },
    { ...mkShot({ id: "sz", index: 2, label: "Z" }), storyboardPanelId: "z" },
    { ...mkShot({ id: "hand", index: 3, label: "Hand", durationSeconds: 5 }) },
  ];
  const timeline = filmTimeline({ preview: null, panels, shots });
  const still = filmDock({ timeline, shots, panels, lens: "still" });
  assert.equal(still.source, "board");
  assert.deepEqual(still.ribbons.map((ribbon) => [ribbon.title, ribbon.kind, ribbon.startSeconds, ribbon.seconds]),
    [["Scene 1", "plan", 0, 5], ["Scene 2", "plan", 5, 4], ["Not in the plan", "unplaced", 9, 5]]);
  assert.deepEqual(still.slots.map((slot) => [slot.number, slot.shot?.id ?? null, slot.startSeconds, slot.seconds, slot.picture.kind]),
    [[1, "sx", 0, 2, "still"], [2, null, 2, 3, "placeholder"], [3, "sz", 5, 4, "placeholder"], [4, "hand", 9, 5, "placeholder"]]);
  assert.equal(still.totalSeconds, 14);
  assert.equal(filmDock({ timeline, shots, panels, lens: "motion" }).slots[0].picture.kind, "clip", "Motion shows the clip (its poster is the still)");
  const bare = filmDock({ timeline: null, shots: [shots[2], shots[0]], lens: "still" });
  assert.deepEqual(bare.ribbons.map((ribbon) => [ribbon.title, ribbon.kind]), [["The film", "film"]]);
  assert.deepEqual(bare.slots.map((slot) => [slot.number, slot.shot.id]), [[1, "sx"], [2, "hand"]],
    "no plan, no board: the shots in their own order, numbered by their place (shotNumber), not by a stored key a delete left a gap in");
});

test("the dock folds to one line and back, writing nothing but this browser's own preference", async (t) => {
  const stored = new Map();
  const oldWindow = globalThis.window;
  globalThis.window = { localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) } };
  t.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime();
  t.after(() => runtime.dispose());
  const { ProductionFilmstrip } = await runtime.load("@/components/production/production-filmstrip");
  const project = mkProject([shotOf()]);
  const draw = () => runtime.render(ProductionFilmstrip, { project, selectedShotId: "s1", onSelect() {}, lens: "motion" });
  let tree = draw();
  assert.equal(tree.props["data-dock-lens"], "motion");
  const fold = () => renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] !== undefined)[0];
  assert.equal(fold().props["aria-expanded"], true);
  await clickRendered(fold());
  tree = draw();
  assert.equal(tree.props["data-dock-collapsed"], "");
  assert.equal(renderedNodes(tree, (node) => node.props["aria-label"] === "Shots in film order").length, 0, "folded: one line, no frames");
  assert.equal(stored.get("zb-dock-collapsed"), "1");
  await clickRendered(fold());
  tree = draw();
  assert.equal(renderedNodes(tree, (node) => node.props["aria-label"] === "Shots in film order").length, 1);
  assert.equal(stored.get("zb-dock-collapsed"), "0");
});

test("a press's cost is this machine's measured time for the same lane, or says none is measured", () => {
  const render = (kind, stage, seconds, status = "succeeded") => ({ id: `${kind}-${seconds}`, kind, stage, status, shotId: "s", projectId: "p", seconds, at: "2026-11-18T00:00:00Z", error: null });
  const renders = [
    render("workflow-package-project-keyframe", "keyframe", 150), render("workflow-package-project-keyframe", "keyframe", 170), render("workflow-package-project-keyframe", "keyframe", 160),
    render("workflow-package-storyboard-panel", "keyframe", 4), render("workflow-package-lab-run", "keyframe", 47),
    render("render-stage", "clip", 240), render("render-stage", "clip", 999, "failed"),
  ];
  assert.deepEqual(measuredRenderTime(renders, "still"), { seconds: 160, count: 3 }, "sketches and Lab Runs are other lanes");
  assert.deepEqual(measuredRenderTime(renders, "clip"), { seconds: 240, count: 1 }, "a failed Run is not a time");
  assert.equal(measuredRenderTime([render("workflow-package-lab-run", "keyframe", 47)], "still"), null);
  assert.equal(renderPressCost({ medium: "still", count: 1, measured: measuredRenderTime(renders, "still") }).text, "GPU · 1 still · about 3 min");
  assert.equal(renderPressCost({ medium: "still", count: 5, measured: { seconds: 80, count: 4 } }).text, "GPU · 5 stills · about 7 min");
  assert.equal(renderPressCost({ medium: "clip", count: 1, lengthSeconds: 6, measured: { seconds: 240, count: 1 } }).text, "GPU · 1 clip · 6.0 s · about 4 min");
  assert.equal(renderPressCost({ medium: "clip", count: 2, measured: null }).text, `GPU · 2 clips · ${UNMEASURED_TIME}`);
  assert.equal(renderPressCost({ medium: "clip", count: 1, measured: undefined }).text, "GPU · 1 clip", "before the times are read, nothing about time");
  assert.deepEqual([locationViewCost(4), locationViewTime(1), locationQueuePlace(1), locationQueuePlace(2), locationQueuePlace(12)],
    ["GPU · 4 stills · about 8 min", "about 2 min", "next in line", "2nd in line", "12th in line"], "the location studio's words");
});

test("the cost chip reads the telemetry once and shows the measured time beside the press", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push(`${options.method ?? "GET"} ${url}`);
    return Response.json({ renders: [{ id: "a", kind: "render-stage", stage: "clip", status: "succeeded", seconds: 200, at: "2026-11-18T00:00:00Z", shotId: "s", projectId: "p", error: null }] });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/production/render-cost-chip"] });
  t.after(() => runtime.dispose());
  const { RenderCostChip } = await runtime.load("@/components/production/render-cost-chip");
  const draw = () => runtime.render("div", { children: [{ type: RenderCostChip, props: { medium: "clip", lengthSeconds: 8 }, key: "a" }, { type: RenderCostChip, props: { medium: "still", count: 2 }, key: "b" }] });
  assert.deepEqual(renderedNodes(draw(), (node) => node.props["data-render-cost"] !== undefined).map(words), ["GPU · 1 clip · 8.0 s", "GPU · 2 stills"], "nothing about time until it is read");
  await runtime.flushEffects();
  const [clip, still] = renderedNodes(draw(), (node) => node.props["data-render-cost"] !== undefined);
  assert.equal(words(clip), "GPU · 1 clip · 8.0 s · about 4 min");
  assert.match(clip.props.title, /median of the last 1 finished shot clip on this machine/);
  assert.equal(words(still), `GPU · 2 stills · ${UNMEASURED_TIME}`);
  assert.deepEqual(requests, ["GET /api/telemetry?limit=200"], "one read serves every chip");
});

test("Compare takes opens the shot's own take beside the newest earlier one, the same size, and writes nothing (owner, 2026-12-01)", async (t) => {
  const { draw, writes, runtime } = await mountStack(t);
  /* The caller's "Compare takes" beside the media changes the signal; the stack opens the comparison on its own. */
  draw({ compareSignal: 1 });
  await runtime.flushEffects();
  const tree = draw({ compareSignal: 1 });
  const pair = renderedNodes(tree, (node) => node.props["data-take-compare"] !== undefined);
  assert.equal(pair.length, 1, "one comparison");
  const captions = renderedNodes(pair[0], (node) => node.type === "figcaption").map(words);
  assert.equal(captions.length, 2);
  assert.match(captions[0], /^Now · t3, the shot's take · seed 903306090/);
  assert.match(captions[1], /^t2 · seed 41/, "the newest earlier finished take, not the failed one");
  assert.ok(renderedNodes(tree, (node) => node.props["data-take-detail"] !== undefined).length, "its detail, with its own restore press, below");
  /* The stack's own toggle closes it. */
  await clickRendered(renderedNodes(draw(), (node) => node.props["data-take-compare-toggle"] !== undefined)[0]);
  assert.equal(renderedNodes(draw(), (node) => node.props["data-take-compare"] !== undefined).length, 0);
  assert.deepEqual(writes(), [], "comparing writes nothing");
});
