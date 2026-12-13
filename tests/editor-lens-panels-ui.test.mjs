/**
 * EDITOR MODE'S PANELS, MOUNTED (P9, spec §6.3), with HTTP intercepted.
 *
 * Held here: Compare reads the shot's takes and the two compared Runs' receipts by GET and writes nothing to preview;
 * `]` (handed in as a key's command) steps the take in front and is handed back once; Pick on an earlier still posts that
 * still's Run to restore-still, exactly; Use in the cut reads the cut, then posts the cut's own swap-source batch with the
 * take imported from the source bin, under the compare-and-swap identity it read, exactly. Start the cut waits, saying why,
 * while no shot has a clip, and starts from the plan with the cut's own create, exactly. The lanes draw every shot's four
 * stages from the GPU's line and this project's Runs, and a cell hands back its shot and lens. The panels' keys: G and F say
 * why they wait before a cut exists, and C on the Board lens opens Compare at the shot's lens. A drawn Film sketch says
 * its planned size beside it, in the server's words for the drawn sketch, on the Board lens, under a chosen card and in
 * the panel editor, and says nothing where the server has none; its plan line follows how the sketch was drawn, and an
 * undrawn panel's how its press will draw it (issue #255). No press renders.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const words = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const RUN = (n) => `0000000${n}-0000-4000-8000-00000000000${n}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const run = (fields) => ({ status: "succeeded", finishedAt: null, output: null, sha256: null, byteLength: null, seed: null, admittedSeed: null, packageId: null,
  seconds: null, error: null, fromStillSha256: null, receipt: true, ...fields });
const RUNS = [
  run({ runId: RUN(1), kind: "still", createdAt: "2026-11-18T08:00:00.000Z", output: ref("still-1.png", "kf"), sha256: "a".repeat(64), seed: 7, admittedSeed: 7, packageId: "flux2-klein-base-4b-edit" }),
  run({ runId: RUN(2), kind: "still", createdAt: "2026-11-18T09:00:00.000Z", output: ref("still-2.png", "kf"), sha256: "b".repeat(64), seed: 8, admittedSeed: 8, packageId: "flux2-klein-base-4b-edit" }),
  run({ runId: RUN(3), kind: "clip", createdAt: "2026-11-18T09:10:00.000Z", output: ref("clip-1.mp4", "video"), sha256: "c".repeat(64), seed: 41, admittedSeed: 41, packageId: "ltx25-i2v-two-stage" }),
  run({ runId: RUN(4), kind: "clip", createdAt: "2026-11-18T09:20:00.000Z", output: ref("clip-2.mp4", "video"), sha256: "d".repeat(64), seed: 903306090, admittedSeed: 424242, packageId: "ltx25-i2v-two-stage" }),
];
const RECEIPTS = { [RUN(1)]: { runId: RUN(1), words: "She waits by the door.", headAngle: null, verdict: null }, [RUN(2)]: { runId: RUN(2), words: "She waits.", headAngle: null, verdict: null },
  [RUN(3)]: { runId: RUN(3), words: "She turns.", headAngle: null, verdict: null }, [RUN(4)]: { runId: RUN(4), words: "She turns.", headAngle: null, verdict: null } };
const shotOf = (fields = {}) => ({ ...mkShot({ id: "s1", index: 1, label: "Arrival", keyframe: ref("still-2.png", "kf"), clip: ref("clip-2.mp4", "video"), clipRunId: RUN(4), status: "completed", stage: "done" }),
  keyframeRunId: RUN(2), motionPrompt: "She turns.", prompt: "She waits.", updatedAt: "2026-11-18T12:00:00.000Z", takes: [{ clip: ref("clip-1.mp4", "video"), clipRunId: RUN(3), createdAt: "2026-11-18T10:00:00.000Z" }], ...fields });
const source = (id, shotId, filename, clipRunId, sha256) => ({ id, label: id, kind: "video", shotId, hasAudio: false, ref: ref(filename, "video"), clipRunId, sha256, byteLength: 1, frameCount: 48, fpsNumerator: 24, fpsDenominator: 1 });
const SEQUENCE = { version: 1, id: "seq", name: "First cut", fps: 24, width: 1920, height: 1080, sources: [source("src-2", "s1", "clip-2.mp4", RUN(4), "d".repeat(64))],
  tracks: [{ id: "v1", kind: "video", label: "V1", order: 0, muted: false, solo: false, locked: false, gain: 1 }], instances: [{ id: "i1", sourceId: "src-2", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] };
const EDITOR = { revision: 1, cursor: "h1", history: [{ id: "h1", parentId: null, label: "Start", sequence: SEQUENCE, createdAt: "2026-11-18T12:00:00.000Z" }], redoIds: [], versions: [], exports: [] };
const BIN = [{ key: "k".repeat(64), label: "Shot 1 · earlier take", kind: "video", shotId: "s1", takeRunId: RUN(3), ref: ref("clip-1.mp4", "video") }];
const EXPECTED = "e".repeat(64);

/** Every request recorded; GETs answered from the fixtures, writes by `answer`. */
function intercept(t, answer = () => { throw new Error("no write expected"); }, extra = () => null) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const call = { url: String(url), method: options.method ?? "GET", body: options.body };
    requests.push(call);
    if (call.method !== "GET") return answer(call);
    const address = new URL(call.url, "http://studio.test"), own = extra(address);
    if (own) return Response.json(own);
    if (address.pathname.endsWith("/takes/receipts")) return Response.json({ receipts: address.searchParams.getAll("run").map((id) => RECEIPTS[id]) });
    if (address.pathname.endsWith("/takes")) return Response.json({ runs: RUNS });
    if (address.pathname.endsWith("/edit-sequence")) return Response.json({ editor: EDITOR, sequence: SEQUENCE, plan: null, expected: EXPECTED, sources: BIN });
    if (address.pathname === "/api/queue") return Response.json({ items: [], comfyReachable: true });
    if (address.pathname.endsWith("/active-work")) return Response.json({ shots: [] });
    if (address.pathname === "/api/telemetry") return Response.json({ renders: [] });
    return Response.json({ error: `not in this test: ${call.url}` }, { status: 404 });
  });
  return { requests, writes: () => requests.filter((call) => call.method !== "GET") };
}
const MODULES = ["@/components/storyboard/film-panel-sketch", "@/components/editor/take-compare", "@/components/editor/take-receipts", "@/components/editor/use-cut-post", "@/components/editor/start-cut-action",
  "@/components/editor/film-lanes", "@/components/editor/editor-lens-panels", "@/components/production/render-cost-chip"];
async function mount(t, specifier, name, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: MODULES });
  t.after(() => runtime.dispose());
  const Component = (await runtime.load(specifier))[name];
  let current = props;
  const draw = (next = {}) => { current = { ...current, ...next }; return runtime.render(Component, current); };
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects();
  return { draw, runtime, settle: async () => { draw(); await runtime.flushEffects(); return draw(); } };
}
const button = (tree, label) => renderedNodes(tree, (node) => node.type === "button" && words(node) === label)[0];

test("Compare reads the takes and both receipts, steps A on ] and hands it back once, and Pick posts the earlier still's Run to restore-still", async (t) => {
  const restored = shotOf({ keyframe: ref("still-1.png", "kf"), keyframeRunId: RUN(1) });
  const http = intercept(t, (call) => { assert.equal(call.url, "/api/projects/p1/shots/s1/restore-still"); return Response.json({ shot: restored, runId: RUN(1), sha256: "a".repeat(64) }); });
  const updated = [], done = [];
  const project = mkProject([shotOf()], { id: "p1" });
  const view = await mount(t, "@/components/editor/take-compare", "TakeCompare", { project, shot: project.shots[0], lens: "still", onShotUpdated: (shot) => updated.push(shot),
    onProjectUpdated: () => { throw new Error("no project change"); }, onCommandDone: (at) => done.push(at) });
  let tree = await view.settle();
  assert.deepEqual(http.requests.map((call) => `${call.method} ${call.url}`), ["GET /api/projects/p1/shots/s1/takes", `GET /api/projects/p1/shots/s1/takes/receipts?run=${RUN(2)}&run=${RUN(1)}`],
    "the takes, then the receipts of A (the shot's still) and B (the other)");
  assert.deepEqual(renderedNodes(tree, (node) => node.props["data-compare-take"] !== undefined).map((node) => [node.props["data-compare-take"], node.props["aria-pressed"]]), [[2, true], [1, false]]);
  assert.match(words(renderedNodes(tree, (node) => node.props["data-receipt-row"] === "words")[0]), /= the shot's words now ≠ the shot's words now/, "t2 bound the still's words now, t1 others");
  assert.equal(button(tree, "Pick t2 for the shot").props.disabled, true, "the shot's own still has nothing to pick");
  /* Owner, 2026-11-20: in the editor's 350px inspector on a 1500px screen, the xl SCREEN breakpoint set Compare and its
     receipts side by side and crushed Compare. The split is keyed to the box's own width; stacked, the stage is 16:9. */
  const box = renderedNodes(tree, (node) => node.props["data-editor-compare"] === "still")[0];
  assert.match(box.props.className, /@container/);
  const grid = renderedNodes(box, (node) => typeof node.props.className === "string" && /\bgrid\b/.test(node.props.className))[0];
  assert.match(grid.props.className, /@min-\[52rem\]:grid-cols-/);
  assert.doesNotMatch(grid.props.className, /(^|\s)xl:grid-cols/, "never the screen's width");
  assert.match(renderedNodes(tree, (node) => node.props["data-compare-stage"] !== undefined)[0].props.className, /aspect-video/);
  view.draw({ command: { action: "take-next", at: 1 } });
  tree = await view.settle(); tree = await view.settle();
  assert.deepEqual(done, [1], "the key's ask is handed back once");
  assert.deepEqual(renderedNodes(tree, (node) => node.props["data-compare-take"] === 1)[0].props["aria-pressed"], true, "] past the newest wraps to the oldest");
  assert.deepEqual(http.writes(), [], "previewing writes nothing");
  await clickRendered(button(tree, "Pick t1 for the shot"));
  assert.deepEqual(http.writes().map((call) => [call.method, call.url, JSON.parse(call.body)]), [["POST", "/api/projects/p1/shots/s1/restore-still", { runId: RUN(1) }]]);
  assert.deepEqual(updated, [JSON.parse(JSON.stringify(restored))]);
  assert.match(words(view.draw()), /t1 is the shot's still again, its bytes checked against its Run/);
});

test("Use in the cut reads the cut, then posts the cut's own swap-source with the take imported from the bin, under the identity it read", async (t) => {
  const answered = { editor: EDITOR, sequence: SEQUENCE, plan: null, expected: "f".repeat(64), sources: BIN, project: { id: "p1", answered: true } };
  const http = intercept(t, () => Response.json(answered));
  const projects = [];
  const project = { ...mkProject([shotOf()], { id: "p1" }), editor: EDITOR };
  const view = await mount(t, "@/components/editor/take-compare", "TakeCompare", { project, shot: project.shots[0], lens: "motion", onShotUpdated: () => {}, onProjectUpdated: (next) => projects.push(next) });
  let tree = await view.settle();
  assert.equal(button(tree, "Use t2 in the cut").props.disabled, true, "A is the take the cut plays already");
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["data-compare-take"] === 1)[0]);
  tree = await view.settle();
  await clickRendered(button(tree, "Use t1 in the cut"));
  const [write] = http.writes();
  assert.equal(http.requests.at(-2).url, "/api/projects/p1/edit-sequence", "the cut is read first");
  assert.equal(write.url, "/api/projects/p1/edit-sequence");
  const body = JSON.parse(write.body);
  assert.match(body.requestId, UUID);
  const sourceId = body.imports?.[0]?.sourceId;
  assert.match(sourceId, UUID);
  assert.deepEqual(body, { action: "commands", label: "Use t1 of 01 Arrival in the cut", commands: [{ kind: "swap-source", instanceId: "i1", sourceId, fit: "ripple", linked: false }],
    imports: [{ sourceKey: "k".repeat(64), sourceId }], expected: EXPECTED, requestId: body.requestId });
  assert.deepEqual(projects, [{ id: "p1", answered: true }], "the answered project replaces the page's");
  assert.match(words(view.draw()), /The cut plays t1 now: one edit/);
});

test("Start the cut waits while no shot has a clip, saying why, and starts from the plan with the cut's own create", async (t) => {
  const waiting = mkProject([mkShot({ id: "a", index: 1 }), mkShot({ id: "b", index: 2 })], { id: "p1" });
  intercept(t);
  const idle = await mount(t, "@/components/editor/start-cut-action", "StartCutAction", { project: waiting, onProjectUpdated: () => {} });
  const press = button(await idle.settle(), "Start the cut ▾");
  assert.equal(press.props.disabled, true);
  assert.match(press.props.title, /The cut starts once a shot has a clip: 0 of 2 have one/);

  const ready = mkProject([mkShot({ id: "a", index: 1, clip: ref("a.mp4", "video") }), mkShot({ id: "b", index: 2, clip: ref("b.mp4", "video") })], { id: "p2" });
  t.mock.restoreAll();
  const http = intercept(t, () => Response.json({ editor: EDITOR, sequence: SEQUENCE, plan: null, expected: EXPECTED, sources: [], project: { id: "p2" } }));
  const started = [];
  const view = await mount(t, "@/components/editor/start-cut-action", "StartCutAction", { project: ready, onProjectUpdated: () => {}, onStarted: () => started.push(true) });
  await clickRendered(button(await view.settle(), "Start the cut ▾"));
  await clickRendered(button(await view.settle(), "Start from the plan"));
  const body = JSON.parse(http.writes()[0].body);
  assert.deepEqual(body, { action: "create", name: "First cut", from: "current-cut", expected: EXPECTED, requestId: body.requestId });
  assert.match(body.requestId, UUID);
  assert.deepEqual(started, [true]);
  /* Start empty is the same create, from nothing. */
  await clickRendered(button(await view.settle(), "Start the cut ▾"));
  await clickRendered(button(await view.settle(), "Start empty"));
  const empty = JSON.parse(http.writes()[1].body);
  assert.deepEqual(empty, { action: "create", name: "First cut", from: "empty", expected: EXPECTED, requestId: empty.requestId });
  assert.notEqual(empty.requestId, body.requestId, "each press is its own request");
});

test("the lanes draw every shot's four stages from the GPU's line and the project's Runs, and a cell hands back its shot and lens", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const shots = [shotOf(), { ...mkShot({ id: "s2", index: 2, label: "Hum", status: "queued", stage: "keyframe", promptId: RUN(9) }) }];
  intercept(t, undefined, (address) => address.pathname === "/api/queue" ? { items: [{ jobId: "x", kind: "render clip", status: "running", createdAt: "2026-11-18T10:00:00.000Z", jobClass: "gpu" },
    { jobId: RUN(9), kind: "workflow package", status: "queued", createdAt: "2026-11-18T10:01:00.000Z", jobClass: "gpu" }] }
    : address.pathname.endsWith("/active-work") ? { shots: [{ shotId: "s2", stage: "keyframe", status: "queued", runId: RUN(9) }] } : null);
  const chosen = [];
  const project = mkProject(shots, { id: "p1" });
  const view = await mount(t, "@/components/editor/film-lanes", "FilmLanesPanel", { project, shot: shots[0], lens: "still", onSelect: (shotId, lens) => chosen.push([shotId, lens]) });
  let tree = await view.settle(); tree = await view.settle();
  const cells = renderedNodes(tree, (node) => node.props["data-lane-cell"] !== undefined).map((node) => [node.props["data-cell-shot"], node.props["data-lane-cell"], node.props["data-cell-state"]]);
  assert.deepEqual(cells, [["s1", "board", "missing"], ["s2", "board", "missing"], ["s1", "still", "done"], ["s2", "still", "queued"], ["s1", "clip", "done"], ["s2", "clip", "missing"],
    ["s1", "cut", "missing"], ["s2", "cut", "missing"]]);
  assert.match(words(renderedNodes(tree, (node) => node.props["data-gpu-line"] !== undefined)[0]), /^GPU · 1 still of this film in line · time not measured on this machine yet · 1 other job on the GPU's line$/);
  assert.match(renderedNodes(tree, (node) => node.props["data-cell-shot"] === "s2" && node.props["data-lane-cell"] === "still")[0].props["aria-label"], /still · next in line/);
  await clickRendered(renderedNodes(tree, (node) => node.props["data-cell-shot"] === "s2" && node.props["data-lane-cell"] === "clip")[0]);
  assert.deepEqual(chosen, [["s2", "motion"]], "the Clip row opens the Motion lens");
});

test("the panels' keys: ] steps Compare, G and F say why they wait before a cut, and C on Board opens Compare at the shot's lens", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const listeners = [], oldWindow = globalThis.window;
  globalThis.window = { addEventListener: (name, fn) => listeners.push([name, fn]), removeEventListener: (name, fn) => { const at = listeners.findIndex((row) => row[0] === name && row[1] === fn); if (at >= 0) listeners.splice(at, 1); },
    localStorage: { getItem: () => null, setItem() {} } };
  t.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  intercept(t);
  const lenses = [];
  const project = mkProject([shotOf()], { id: "p1" });
  const view = await mount(t, "@/components/editor/editor-lens-panels", "EditorLensPanels", { project, shot: project.shots[0], lens: "still", onLens: (lens) => lenses.push(lens),
    onSelectShot: () => {}, onShotUpdated: () => {}, onProjectUpdated: () => {} });
  const press = async (key) => { for (const [name, fn] of [...listeners]) if (name === "keydown") fn({ key, target: { tagName: "BODY" }, preventDefault() {}, defaultPrevented: false }); return view.settle(); };
  let tree = await view.settle();
  assert.equal(renderedNodes(tree, (node) => node.props["data-compare-take"] === 2)[0].props["aria-pressed"], true);
  tree = await press("["); tree = await view.settle();
  assert.equal(renderedNodes(tree, (node) => node.props["data-compare-take"] === 1)[0].props["aria-pressed"], true, "[ is the older take");
  tree = await press("g");
  assert.match(words(renderedNodes(tree, (node) => node.props["data-editor-notice"] !== undefined)[0]), /New take… starts from the shot's clip in the cut, and there is no cut yet/);
  tree = await press("f");
  assert.match(words(renderedNodes(tree, (node) => node.props["data-editor-notice"] !== undefined)[0]), /Match frame reads the cut's playhead, and there is no cut yet/);

  view.draw({ lens: "board" });
  await press("c");
  assert.deepEqual(lenses, ["motion"], "the shot has a clip, so C opens Compare at Motion");
});

test("the Board lens draws an undrawn sketch from its own press, says what a Film sketch is, and takes the drawn board back", async (t) => {
  /* Issue #255: "No sketch drawn yet" was a dead line; the press admits through the panel's own render route and follows the Run. */
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const AT = "2026-11-22T00:00:00.000Z", PANEL_RENDER = "/api/projects/p1/storyboard-board/panels/panel-1/render";
  const panel = { id: "panel-1", order: 0, sceneNumber: 1, beat: "Dawn at the door", sketchPrompt: "She stands at the heavy wooden door.", seed: 7, camera: "static", subjectArrows: [],
    film: { version: 1 }, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: AT, updatedAt: AT };
  const drawn = { ...panel, art: { ref: ref("panel-1.png", "storyboard"), width: 1920, height: 1088, runId: RUN(5), sourceSha256: "f".repeat(64), settledAt: AT } };
  const board = (row) => ({ version: 1, id: "board", title: "Board", panels: [row], createdAt: AT, updatedAt: AT });
  const http = intercept(t, (call) => {
    assert.deepEqual([call.method, call.url, call.body], ["POST", PANEL_RENDER, "{}"], "the panel's own render route, with nothing in its body");
    return Response.json({ phase: "queued", panel, runId: RUN(5), error: null }, { status: 202 });
  }, (address) => address.pathname === PANEL_RENDER
    ? address.searchParams.get("describe") === "1" ? { phase: "idle", panel, runId: null, error: null, filmSketch: { form: "place", instruction: "Use Image 1 for the place." } } : { phase: "completed", panel: drawn, runId: RUN(5), error: null }
    : address.pathname === "/api/projects/p1/storyboard-board" ? { board: board(drawn), staleSketchPanelIds: [] } : null);
  const updated = [];
  const shot = shotOf({ storyboardPanelId: "panel-1" });
  const project = { ...mkProject([shot], { id: "p1" }), storyboardBoard: board(panel) };
  const view = await mount(t, "@/components/editor/editor-lens-panels", "EditorLensPanels", { project, shot, lens: "board", onLens: () => {}, onSelectShot: () => {},
    onShotUpdated: () => {}, onProjectUpdated: (next) => updated.push(next) });
  let tree = await view.settle();
  const lensWords = words(renderedNodes(tree, (node) => node.props["data-lens-board"] !== undefined)[0]);
  assert.doesNotMatch(lensWords, /No sketch drawn yet/);
  assert.match(lensWords, /The still is drafted from the place picture; this sketch is the plan\./, "said where the server says the sketch is drawn over the place's picture");
  await clickRendered(button(tree, "Draw this sketch · GPU"));
  for (let tick = 0; tick < 20 && updated.length === 0; tick += 1) { t.mock.timers.tick(1500); await new Promise((resolve) => setImmediate(resolve)); }
  assert.deepEqual(http.writes().map((call) => `${call.method} ${call.url}`), [`POST ${PANEL_RENDER}`], "one Run, and no other write");
  assert.deepEqual(updated.map((next) => next.storyboardBoard.panels[0].art.runId), [RUN(5)], "the drawn board comes back to the project");
});

test("a drawn Film sketch says its planned size beside it, as the server read the drawn sketch, on the Board lens and under a chosen card", async (t) => {
  /* Issue #255: on front-facing close and medium panels the sketch never drew the planned size (0 of 18 measured cells). */
  const AT = "2026-11-22T00:00:00.000Z", PANEL_RENDER = "/api/projects/p1/storyboard-board/panels/panel-1/render";
  const LINE = "Planned close: the sketch shows where she stands, not how close the shot is.";
  const panel = { id: "panel-1", order: 0, sceneNumber: 1, beat: "At the jetty", sketchPrompt: "She stands at the wooden jetty.", seed: 7, camera: "static", subjectArrows: [],
    film: { version: 1 }, art: { ref: ref("panel-1.png", "storyboard"), width: 1920, height: 1088, runId: RUN(5), sourceSha256: "f".repeat(64), settledAt: AT },
    artRunId: null, lastRunId: RUN(5), renderError: null, createdAt: AT, updatedAt: AT };
  const board = { version: 1, id: "board", title: "Board", panels: [panel], createdAt: AT, updatedAt: AT };
  let drawn = { composer: "film-sketch@1", form: "place", sizeLine: LINE };
  intercept(t, undefined, (address) => address.pathname === PANEL_RENDER && address.searchParams.get("describe") === "1"
    ? { phase: "completed", panel, runId: RUN(5), error: null, filmSketch: { form: "place", instruction: "Use Image 1 for the place.", composer: "film-sketch@2", drawn } } : null);
  const shot = shotOf({ storyboardPanelId: "panel-1" });
  const project = { ...mkProject([shot], { id: "p1" }), storyboardBoard: board };
  const lens = await mount(t, "@/components/editor/editor-lens-panels", "EditorLensPanels", { project, shot, lens: "board", onLens: () => {}, onSelectShot: () => {},
    onShotUpdated: () => {}, onProjectUpdated: () => {} });
  const lensTree = await lens.settle();
  const said = renderedNodes(lensTree, (node) => node.props["data-film-sketch-size"] !== undefined);
  assert.deepEqual(said.map(words), [LINE], "beside the sketch, in the server's words for the drawn sketch");
  assert.match(words(renderedNodes(lensTree, (node) => node.props["data-lens-board"] !== undefined)[0]), /The still is drafted from the place picture; this sketch is the plan\./);
  /* The chosen card's form: no picture of its own, the same lines under the card. */
  const card = await mount(t, "@/components/storyboard/film-panel-sketch", "FilmPanelSketch", { projectId: "p1", panel, picture: false, onBoardChanged: () => {} });
  assert.deepEqual(renderedNodes(await card.settle(), (node) => node.props["data-film-sketch-size"] !== undefined).map(words), [LINE]);
  /* A new sketch replaces it: until the server has read the new one back, the old sketch's line is not said beside it. */
  let release = () => {};
  const held = new Promise((resolve) => { release = resolve; });
  t.mock.method(globalThis, "fetch", async () => { await held;
    return Response.json({ phase: "completed", panel, runId: RUN(6), error: null, filmSketch: { form: "place", instruction: "Use Image 1 for the place.", composer: "film-sketch@2", drawn: null } }); });
  card.draw({ panel: { ...panel, art: { ...panel.art, runId: RUN(6), sourceSha256: "e".repeat(64) }, lastRunId: RUN(6), updatedAt: "2026-11-22T00:05:00.000Z" } });
  assert.equal(renderedNodes(await card.settle(), (node) => node.props["data-film-sketch-size"] !== undefined).length, 0, "the read for the earlier sketch is not the new one's");
  release();
  assert.equal(renderedNodes(await card.settle(), (node) => node.props["data-film-sketch-size"] !== undefined).length, 0, "and the new one planned none");
  t.mock.restoreAll();
  intercept(t, undefined, (address) => address.pathname === PANEL_RENDER && address.searchParams.get("describe") === "1"
    ? { phase: "completed", panel, runId: RUN(5), error: null, filmSketch: { form: "place", instruction: "Use Image 1 for the place.", composer: "film-sketch@2", drawn } } : null);
  /* A drawn sketch the server cannot read back, or one that planned no close or medium shot: no line, never the plan's guess. */
  for (const answer of [null, { composer: "film-sketch@2", form: "place", sizeLine: null }]) {
    drawn = answer;
    const quiet = await mount(t, "@/components/storyboard/film-panel-sketch", "FilmPanelSketch", { projectId: "p1", panel, picture: false, onBoardChanged: () => {} });
    assert.equal(renderedNodes(await quiet.settle(), (node) => node.props["data-film-sketch-size"] !== undefined).length, 0, JSON.stringify(answer));
  }
});

test("a drawn Film sketch's plan line follows how it WAS drawn; an undrawn one's, how its press will draw it", async (t) => {
  const AT = "2026-11-22T00:00:00.000Z", PANEL_RENDER = "/api/projects/p1/storyboard-board/panels/panel-1/render";
  const PLAN_LINE = /The still is drafted from the place picture; this sketch is the plan\./;
  const art = { ref: ref("panel-1.png", "storyboard"), width: 1920, height: 1088, runId: RUN(5), sourceSha256: "f".repeat(64), settledAt: AT };
  const panel = { id: "panel-1", order: 0, sceneNumber: 1, beat: "At the jetty", sketchPrompt: "She stands at the wooden jetty.", seed: 7, camera: "static", subjectArrows: [],
    film: { version: 1 }, art, artRunId: null, lastRunId: RUN(5), renderError: null, createdAt: AT, updatedAt: AT };
  let answer = null;
  intercept(t, undefined, (address) => address.pathname === PANEL_RENDER && address.searchParams.get("describe") === "1"
    ? { phase: "completed", panel, runId: RUN(5), error: null, filmSketch: answer } : null);
  const said = async (shown) => {
    const view = await mount(t, "@/components/storyboard/film-panel-sketch", "FilmPanelSketch", { projectId: "p1", panel: shown, picture: false, onBoardChanged: () => {} });
    return PLAN_LINE.test(words(await view.settle()));
  };
  const now = (form, drawn) => ({ form, instruction: "Use Image 1 for the place.", composer: "film-sketch@2", drawn });
  answer = now("words", { composer: "film-sketch@2", form: "place", sizeLine: null });
  assert.equal(await said(panel), true, "drawn over the place's picture, though a draw now would be from words");
  answer = now("place", { composer: "film-sketch@2", form: "words", sizeLine: null });
  assert.equal(await said(panel), false, "drawn from its words, though a draw now would be over the picture");
  answer = now("place", null);
  assert.equal(await said(panel), false, "a sketch the server cannot read back is not described");
  answer = now("place", null);
  assert.equal(await said({ ...panel, art: null, lastRunId: null }), true, "no sketch yet: what the press will draw");
});

test("the panel editor says a drawn Film sketch's planned size beside the sketch, as the server read it", async (t) => {
  const AT = "2026-11-22T00:00:00.000Z", MODULE = "@/components/storyboard/storyboard-panel-editor";
  const LINE = "Planned medium: the sketch shows where she stands, not how close the shot is.";
  const panel = { id: "panel-1", order: 0, sceneNumber: 1, beat: "On the bridge", sketchPrompt: "She stands at the near end of a bridge.", seed: 7, camera: "static", subjectArrows: [],
    shotSize: "medium", subjectPlacement: "centred", holdSeconds: 5, film: { version: 1 },
    art: { ref: ref("panel-1.png", "storyboard"), width: 1920, height: 1088, runId: RUN(5), sourceSha256: "f".repeat(64), settledAt: AT },
    artRunId: null, lastRunId: RUN(5), renderError: null, createdAt: AT, updatedAt: AT };
  let drawn = { composer: "film-sketch@2", form: "place", sizeLine: LINE };
  t.mock.method(globalThis, "fetch", async (url) => {
    const address = new URL(String(url), "http://studio.test");
    return Response.json(address.searchParams.get("describe") === "1"
      ? { phase: "completed", panel, runId: RUN(5), error: null, filmSketch: { form: "place", instruction: "Use Image 1 for the place.", composer: "film-sketch@2", drawn } } : {});
  });
  /* The editor's Escape listener is the only other effect it mounts; it is given a window that listens to nothing. */
  const hadWindow = Object.hasOwn(globalThis, "window"), window = globalThis.window, runtimes = [];
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  /* Unmounted while that window is still there, then the global put back as it was. */
  t.after(() => { for (const runtime of runtimes) runtime.dispose(); if (hadWindow) globalThis.window = window; else delete globalThis.window; });
  const open = async (shown) => {
    const runtime = await componentRuntime({ mountEffects: true, clientModules: [MODULE] });
    runtimes.push(runtime);
    const { StoryboardPanelEditor } = await runtime.load(MODULE);
    const props = { projectId: "p1", panel: shown, nextPanel: null, styleContract: null, sketchFidelity: "drawn", sketchMedium: "graphite", sceneSetting: "",
      onClose() {}, onBoardChanged() {}, onPanelSettled() {} };
    runtime.render(StoryboardPanelEditor, props); await runtime.flushEffects(); runtime.render(StoryboardPanelEditor, props); await runtime.flushEffects();
    return renderedNodes(runtime.render(StoryboardPanelEditor, props), (node) => node.props["data-film-sketch-size"] !== undefined).map(words);
  };
  assert.deepEqual(await open(panel), [LINE], "beside the drawn sketch");
  drawn = null;
  assert.deepEqual(await open(panel), [], "nothing the server could not read back");
  drawn = { composer: "film-sketch@2", form: "place", sizeLine: LINE };
  assert.deepEqual(await open({ ...panel, art: null, lastRunId: null }), [], "no sketch, no line");
});
