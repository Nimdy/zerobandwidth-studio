/**
 * EDITOR MODE'S MAIN VIEW, THE WHOLE FILM (P10), mounted: the real film editor over a film of built Shots at every
 * stage (a clip, a still, nothing drawn yet), its reads answered here and every write refused. Held: the Cut panel lists
 * the scenes and shots with their counts and states, the monitor shows the selected slot's best picture and says what
 * holds it, the inspector names the shot, the GPU chip reads the ledger, choosing a row chooses the shot (and the
 * workspace's), the transport moves the playhead, Export without a cut says why, and nothing is written.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { applyEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { filmEditorMonitorSound } from "@/lib/projects/film-editor-model";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const tick = () => new Promise((resolve) => setImmediate(resolve));
const ref = (filename) => ({ filename, subfolder: "tests", type: "output" });
const MODULES = ["@/components/editor/film-editor", "@/components/editor/film-editor-outline", "@/components/editor/film-editor-monitor", "@/components/editor/film-editor-inspector",
  "@/components/editor/film-editor-export", "@/components/editor/film-editor-parts", "@/components/editor/film-editor-live", "@/components/editor/film-editor-timeline", "@/components/editor/film-editor-proposal",
  "@/components/editor/film-editor-words", "@/components/production/render-cost-chip", "@/components/director/film-plan-board",
  "@/components/editor/film-editor-takes", "@/components/production/take-stack", "@/components/editor/use-cut-post", "@/components/editor/film-editor-cut-music",
  "@/components/editor/use-film-editor-popout"];

function film() {
  const shots = [
    { ...mkShot({ id: "s1", index: 1, label: "Arrival", durationSeconds: 5 }), keyframe: ref("s1.png"), keyframeRunId: "k1", clip: ref("s1.mp4"), clipRunId: "c1", status: "completed" },
    { ...mkShot({ id: "s2", index: 2, label: "Listening", durationSeconds: 4 }), keyframe: ref("s2.png"), keyframeRunId: "k2", clip: null, status: "completed" },
    { ...mkShot({ id: "s3", index: 3, label: "Onward", durationSeconds: 6 }), keyframe: null, clip: null, status: "draft" },
  ];
  return { ...mkProject(shots), id: "p", name: "Deep Core", castPolicy: "none" };
}
const run = (runId, kind, createdAt, output) => ({ runId, kind, status: "succeeded", createdAt, finishedAt: createdAt, output, sha256: "a".repeat(64), byteLength: 1, seed: 7, admittedSeed: 7,
  packageId: null, seconds: null, error: null, fromStillSha256: null, receipt: true });
/** The server's peaks of a take's sound (`GET …/edit-sequence/media?kind=peaks`): a bin a hundredth of a second, at one level. */
const peaksOf = (sha256, seconds, level = 0.5) => ({ version: "m1", sha256, sampleRate: 48000, samples: Math.round(seconds * 48000), perSecond: 100,
  peaks: Buffer.from(Array.from({ length: Math.ceil(seconds * 100) }, () => Math.round(level * 255))).toString("base64") });

async function mount(context, project, { activeWork = [], queue = [], answer = null, slots = undefined, lensView = undefined } = {}) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const listeners = [], oldWindow = globalThis.window;
  globalThis.window = { addEventListener: (name, fn) => listeners.push([name, fn]), removeEventListener: (name, fn) => { const at = listeners.findIndex((row) => row[0] === name && row[1] === fn); if (at >= 0) listeners.splice(at, 1); } };
  const keys = { get: (name) => (event) => { for (const [kind, fn] of [...listeners]) if (kind === name) fn(event); } };
  context.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  const reads = [], writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const address = new URL(String(url), "http://sandbox"), path = address.pathname, method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    if (method !== "GET") writes.push({ method, path, body });
    const own = answer?.(method, path, body, address);
    if (own) return own;
    if (method !== "GET") return Response.json({ error: "no writes here" }, { status: 400 });
    reads.push(path);
    if (path === `/api/projects/${project.id}/director`) return Response.json({ messages: [], question: null, summary: "", project, state: { planningStages: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts: [] } });
    if (path === `/api/projects/${project.id}/active-work`) return Response.json({ shots: activeWork });
    if (path === "/api/queue") return Response.json({ items: queue, comfyReachable: true });
    if (path === "/api/telemetry") return Response.json({ renders: [{ id: "t1", kind: "workflow-package-project-keyframe", stage: "keyframe", status: "succeeded", shotId: "s1", projectId: "p", seconds: 120, at: "", error: null },
      { id: "t2", kind: "render-stage", stage: "clip", status: "succeeded", shotId: "s1", projectId: "p", seconds: 300, at: "", error: null }] });
    const takes = /^\/api\/projects\/p\/shots\/([^/]+)\/takes$/.exec(path);
    if (takes) return Response.json({ runs: takes[1] === "s1" ? [run("k1", "still", "2026-11-18T10:00:00.000Z", ref("s1.png")), run("c1", "clip", "2026-11-18T10:05:00.000Z", ref("s1.mp4"))] : takes[1] === "s2" ? [run("k2", "still", "2026-11-18T11:00:00.000Z", ref("s2.png"))] : [] });
    if (path === `/api/projects/${project.id}/edit-sequence/media`) return Response.json(peaksOf(address.searchParams.get("sha256"), 5));
    return Response.json({ error: `not in this test: ${path}` }, { status: 404 });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: MODULES });
  context.after(() => runtime.dispose());
  const { FilmEditor } = await runtime.load("@/components/editor/film-editor");
  const state = { project, selected: [], lens: "still", views: [], closed: 0 };
  const props = () => ({ project: state.project, characters: [], locations: [], lens: state.lens, shot: null, onLens: (lens, view) => { state.lens = lens; state.views.push(view); }, onClose: () => { state.closed++; },
    onSelectShot: (id) => state.selected.push(id), onShotUpdated() {}, onProjectUpdated: (next) => { state.project = next; }, onOpenHelp() {}, ...(slots ? { slots } : {}), ...(lensView ? { lensView } : {}) });
  const draw = () => runtime.render(() => ({ type: FilmEditor, props: props() }), {});
  for (let i = 0; i < 10; i++) { draw(); await runtime.flushEffects(); await tick(); }
  return { draw, keys, reads, writes, state, runtime };
}
const nodes = (tree, attribute) => renderedNodes(tree, (node) => node.props?.[attribute] !== undefined);
const one = (tree, attribute, value) => renderedNodes(tree, (node) => value === undefined ? node.props?.[attribute] !== undefined : node.props?.[attribute] === value)[0];

test("mounted, the whole film at every stage: the Cut panel, the monitor's best picture, the inspector and the GPU line, and nothing is written", async (context) => {
  const project = film();
  const { draw, writes, state, reads } = await mount(context, project, { activeWork: [{ shotId: "s3", stage: "keyframe", status: "queued", runId: "q1" }], queue: [{ status: "queued", kind: "workflow package" }] });
  let tree = draw();
  const outline = one(tree, "data-film-outline");
  assert.match(flat(outline), /The film Deep Core 1 scene · 3 shots · 0:15/);
  assert.deepEqual(nodes(outline, "data-film-count").map((node) => `${node.props["data-film-count"]}:${flat(node)}`), ["clip:1 clip", "rendering:0 rendering", "queued:1 queued", "still:1 still", "sketch:0 sketch"]);
  assert.deepEqual(nodes(outline, "data-film-outline-shot").map((node) => flat(node)), ["01 Arrival Clip 5.0s", "02 Listening Still 4.0s", "03 Onward Queued 6.0s"]);
  assert.match(flat(one(outline, "data-film-scene-gpu")), /^7 GPU min$/, "the GPU spent on its shots, measured from this machine's telemetry");
  assert.equal(flat(one(tree, "data-film-gpu-words")), "1 queued · waits for the GPU");
  assert.equal(one(tree, "data-film-monitor").props["data-film-monitor"], "clip", "the first slot's best picture is its clip");
  assert.equal(renderedNodes(one(tree, "data-film-monitor"), (node) => node.type === "video").length, 1, "and it plays");
  assert.equal(flat(one(tree, "data-film-take-words")), "Take 1 of 1 · the shot's");

  await clickRendered(one(tree, "data-film-outline-shot", 2));
  tree = draw();
  assert.deepEqual(state.selected, ["s2"], "choosing a row chooses the workspace's shot");
  assert.equal(one(tree, "data-film-outline-shot", 2).props["aria-current"], "true");
  assert.equal(flat(one(tree, "data-film-monitor-note")), "Still · holds until it is animated");
  assert.equal(flat(one(tree, "data-film-timecode")), "00:00:05:00", "the playhead moved to the shot's start");
  assert.match(flat(one(tree, "data-film-inspector")), /02 Still Scene 1 · The film Listening 4\.0 s/);

  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Next edit")[0]);
  tree = draw();
  assert.equal(flat(one(tree, "data-film-timecode")), "00:00:09:00", "Next edit: the next shot's start");
  assert.equal(one(tree, "data-film-monitor").props["data-film-monitor"], "queued");
  assert.equal(flat(one(tree, "data-film-monitor-note")), "Queued · waits for the GPU");
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Back one frame")[0]);
  assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:08:23");
  await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && node.props["aria-label"] === "Mark in at the playhead")[0]);
  assert.match(flat(one(draw(), "data-film-editor-keys")), /In 00:00:08:23/);

  await clickRendered(renderedButton(draw(), "Export"));
  assert.match(flat(one(draw(), "data-film-export-why")), /This film has no cut yet\. 1 of 3 shots have a clip/);
  await clickRendered(renderedButton(draw(), "Dock"));
  assert.equal(state.closed, 1, "Dock closes the layer");
  assert.ok(reads.includes("/api/projects/p/active-work") && reads.includes("/api/queue") && reads.includes("/api/telemetry"), "the GPU line is read from the ledger and the telemetry");
  assert.deepEqual(writes, [], "reading the film and moving the playhead write nothing");
});

test("mounted, J, K and L shuttle from the shortcut table, and Space plays; no key writes", async (context) => {
  const { draw, keys, writes } = await mount(context, film());
  const press = (key, extra = {}) => keys.get("keydown")({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: { tagName: "BODY", closest: () => null }, preventDefault() {}, ...extra });
  press("l"); assert.equal(flat(one(draw(), "data-film-shuttle")), "playing");
  press("l"); assert.equal(flat(one(draw(), "data-film-shuttle")), "▶ 2×");
  press("k"); assert.equal(flat(one(draw(), "data-film-shuttle")), "stopped");
  press("j"); assert.equal(flat(one(draw(), "data-film-shuttle")), "◀◀ 1×");
  press("j"); assert.equal(flat(one(draw(), "data-film-shuttle")), "◀◀ 2×");
  press("k");
  press("ArrowDown"); assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:05:00", "↓ is the next edit");
  press("ArrowRight", { shiftKey: true }); assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:06:00", "Shift+→ one second on");
  press("i"); draw(); press("ArrowRight"); draw(); press("o");
  assert.match(flat(one(draw(), "data-film-editor-keys")), /In 00:00:06:00 · Out 00:00:06:01/);
  press("x", { altKey: true });
  assert.doesNotMatch(flat(one(draw(), "data-film-editor-keys")), /In 00/, "Alt+X clears the marks");
  press(" "); assert.equal(one(draw(), "data-film-play").props["aria-label"], "Pause");
  press("k", { target: { tagName: "TEXTAREA", closest: () => ({}) } });
  assert.equal(one(draw(), "data-film-play").props["aria-label"], "Pause", "no key acts while the artist is typing");
  assert.deepEqual(writes, []);
});

test("mounted, the timeline lays the film out by time: the overview, the ruler, a ribbon per scene, slots with their state, titles and music said plainly", async (context) => {
  const { draw, writes, state } = await mount(context, film(), { activeWork: [{ shotId: "s3", stage: "keyframe", status: "running", runId: "r1" }] });
  const lanes = one(draw(), "data-film-timeline");
  assert.match(flat(one(lanes, "data-film-readout")), /^1 scene · 3 shots · 0:15 · 24 fps$/);
  const slots = nodes(lanes, "data-film-slot");
  assert.deepEqual(slots.map((node) => node.props["data-film-state"]), ["clip", "still", "rendering"]);
  const widths = slots.map((node) => node.props.style.width), lefts = slots.map((node) => node.props.style.left);
  const pps = (widths[1] + 3) / 4;
  assert.ok(Math.abs(widths[0] + 3 - 5 * pps) < 0.01 && Math.abs(widths[2] + 3 - 6 * pps) < 0.01, "each slot as long as it runs");
  assert.ok(lefts[0] < lefts[1] && lefts[1] < lefts[2], "in film order");
  assert.match(flat(slots[2]), /^03 Drawing Onward ≈[12]:[0-5][0-9] × 0 6\.0s$/, "work in flight is said in the slot, with its stop");
  assert.equal(one(slots[2], "data-film-slot-job").props["data-film-slot-job"], "running", "about two minutes left: this machine's still median less what has passed");
  assert.equal(renderedNodes(one(lanes, "data-film-overview"), (node) => node.type === "i" && node.props.title).length, 3, "the overview holds a thumbnail per shot");
  assert.match(flat(lanes), /No titles yet: titles and captions are written in the cut, once the film has one\./);
  assert.equal(one(lanes, "data-film-song").props["data-film-song"], "none");
  const clipOnScreen = renderedNodes(one(draw(), "data-film-monitor"), (node) => node.type === "video")[0];
  assert.deepEqual([clipOnScreen.props.muted, clipOnScreen.props["data-film-monitor-volume"]], [false, 1], "with no song, no voiceover and no cut the monitor plays each clip with its sound");
  assert.deepEqual(nodes(lanes, "data-film-sound").map((node) => node.props["data-film-sound"]), [1], "A1 has the one clip's sound; a still and a slot with nothing drawn have none");

  /* The ruler moves the playhead (snapped to the nearest cut); a slot chooses its shot. */
  await one(draw(), "data-film-ruler").props.onPointerDown({ button: 0, clientX: 14 + 5.05 * pps, pointerId: 1, currentTarget: {} });
  assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:05:00", "snapped to the cut at 5 s");
  await clickRendered(one(draw(), "data-film-slot-hit", 3));
  assert.deepEqual(state.selected, ["s3"]);
  assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:09:00");
  assert.ok(one(draw(), "data-film-slot", 3).props.className.includes("zb-fe-clip-selected"));

  /* Snap off, and zoom: in widens every slot, Fit puts the whole film back in view. */
  const snap = () => renderedNodes(draw(), (node) => node.type === "button" && /^Snap/.test(flat(node)))[0];
  await clickRendered(snap());
  assert.match(flat(snap()), /Snap off/);
  await clickRendered(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Zoom in")[0]);
  assert.ok(nodes(draw(), "data-film-slot")[1].props.style.width > widths[1] * 1.3, "zoomed in");
  await clickRendered(renderedButton(draw(), "Fit"));
  assert.equal(nodes(draw(), "data-film-slot")[1].props.style.width, widths[1], "Fit: as before");
  assert.deepEqual(writes, []);
});

test("mounted, A1 · Clip sound: each clip's waveform under its slot from the take its Run recorded, cut at the take's end, following a proposed move", async (context) => {
  /* Three clips: a 3.5 s take in a 5 s slot (a silent hold after it), a 6.04 s take in a 4 s slot, a take with no sound. */
  const project = film();
  project.shots[1] = { ...project.shots[1], clip: ref("s2.mp4"), clipRunId: "c2" };
  project.shots[2] = { ...project.shots[2], keyframe: ref("s3.png"), clip: ref("s3.mp4"), clipRunId: "c3", status: "completed" };
  const take = (runId, file, digit, seconds) => ({ ...run(runId, "clip", "2026-11-18T10:05:00.000Z", ref(file)), sha256: digit.repeat(64), seconds });
  const TAKES = { s1: [take("c1", "s1.mp4", "a", 3.5)], s2: [take("c2", "s2.mp4", "b", 6.04)], s3: [take("c3", "s3.mp4", "c", 6)] };
  const asked = [];
  let release = () => {};
  const held = new Promise((resolve) => { release = resolve; });
  const answer = (method, path, _body, address) => {
    const takes = /^\/api\/projects\/p\/shots\/([^/]+)\/takes$/.exec(path);
    if (method === "GET" && takes) return Response.json({ runs: TAKES[takes[1]] ?? [] });
    if (method !== "GET" || path !== "/api/projects/p/edit-sequence/media") return null;
    const sha256 = address.searchParams.get("sha256");
    asked.push(`${address.searchParams.get("kind")}:${address.searchParams.get("shotId")}:${sha256[0]}`);
    if (sha256 === "c".repeat(64)) return Response.json({ error: "This source has no sound to draw." }, { status: 404 });
    /* The second take's peaks wait: its slot says it is reading them meanwhile. */
    return sha256 === "b".repeat(64) ? held.then(() => Response.json(peaksOf(sha256, 6.04))) : Response.json(peaksOf(sha256, 3.5));
  };
  const { draw, writes, runtime } = await mount(context, project, { answer });
  const sound = (tree) => nodes(tree, "data-film-sound"), waves = (tree) => nodes(tree, "data-film-sound-wave");
  const states = (tree) => sound(tree).map((node) => `${node.props["data-film-sound"]}:${node.props["data-film-sound-state"]}:${flat(node)}`);
  const settle = async (done) => { for (let i = 0; i < 60 && !done(draw()); i++) { await runtime.flushEffects(); await tick(); } };
  await settle((tree) => one(tree, "data-film-sound", 1)?.props["data-film-sound-state"] === "drawn");
  assert.deepEqual(states(draw()), ["1:drawn:", "2:reading:Reading…", "3:reading:Reading…"]);

  release();
  await settle((tree) => one(tree, "data-film-sound", 3)?.props["data-film-sound-state"] !== "reading");
  let tree = draw();
  assert.deepEqual(states(tree), ["1:drawn:", "2:drawn:", "3:none:No sound in this take"]);
  assert.deepEqual([...new Set(asked)], ["peaks:s1:a", "peaks:s2:b", "peaks:s3:c"], "each take asked as peaks, by its shot and the digest its Run recorded");

  /* Each waveform starts at its slot's start (the V1 slot sits 1.5 px inside it) and runs to the slot's end or the take's. */
  const still = tree, slot = (number) => one(still, "data-film-slot", number).props.style, pps = (slot(2).width + 3) / 4;
  const [w1, w2] = waves(tree).map((node) => node.props.style);
  assert.equal(waves(tree).length, 2, "one waveform per clip with sound");
  assert.equal(w1.left, slot(1).left - 1.5); assert.ok(Math.abs(w1.width - 3.5 * pps) < 1e-6, "the 3.5 s take stops at its end: the hold after it is silent");
  assert.equal(w2.left, slot(2).left - 1.5); assert.ok(Math.abs(w2.width - 4 * pps) < 1e-6, "the 6.04 s take is drawn for the slot's 4 s");
  /* Owner, 2026-11-20: shots overlap as in other AI-clip editors. The 6.04 s take's covered 2.04 s is drawn under shot 03's
     start (as much of it as shot 03 is long); the 3.5 s take holds and draws none; the last shot has nothing to lie under. */
  const tails = nodes(tree, "data-film-tail"), slot3 = (slot(3).width + 3) / pps;
  assert.deepEqual(tails.map((node) => node.props["data-film-tail"]), [2]);
  assert.equal(tails[0].props.style.left, slot(2).left - 1.5 + 4 * pps, "from the slot's end");
  assert.ok(Math.abs(tails[0].props.style.width - Math.min(2.04, slot3) * pps) < 1e-6, "for the part of the take past the slot");
  assert.match(one(tree, "data-film-slot-hit", 2).props["aria-label"], /Its clip runs 2\.04 s past the slot, hidden under the next shot\./);
  assert.equal(nodes(tree, "data-film-lead").length, 0, "clips rendered without a lead-in draw none");
  assert.doesNotMatch(one(tree, "data-film-slot-hit", 1).props["aria-label"], /past its slot/);
  const svg = renderedNodes(waves(tree)[0], (node) => node.type === "svg")[0];
  assert.equal(svg.props["data-waveform"], "a".repeat(12), "drawn from that take's bytes");
  assert.match(renderedNodes(svg, (node) => node.type === "polygon")[0].props.points, /^0,\d/);
  /* With no cut there is no press to keep or mute a clip's sound: the cut is where that choice is kept, and the lane says so. */
  assert.equal(flat(one(tree, "data-film-sound-label")), "A1 Clip sound Start the cut to mute");
  assert.match(one(tree, "data-film-sound-label").props.title, /To keep or mute a clip's sound, start the cut \(the bar above\)/);
  assert.match(one(tree, "data-film-sound", 1).props.title, /To keep or mute it, start the cut: a new cut starts it muted until you keep it\.$/);
  assert.deepEqual([nodes(tree, "data-film-sound-toggle").length, nodes(tree, "data-film-sound-all").length, nodes(tree, "data-film-sound-cut").length, nodes(tree, "data-film-sound-listen").length], [0, 0, 0, 0],
    "no press before a cut: keeping, muting and listening are the cut's");
  assert.equal(one(tree, "data-film-sound-lane").props["data-film-sound-lane"], "plays");
  assert.match(flat(one(tree, "data-film-timeline")), /V1 Shots 3 shots A1 Clip sound Start the cut to mute T1 Titles A2 Music/, "the clips' sound sits under V1; music is A2, as in the cut");
  const playing = renderedNodes(one(tree, "data-film-monitor"), (node) => node.type === "video")[0];
  assert.deepEqual([playing.props.muted, playing.props["data-film-monitor-volume"]], [false, 1], "before a cut the monitor plays the clip with its sound");

  /* A drag of shot 01 is a proposal: its sound moves with it, and the others' with theirs. */
  const event = (clientX) => ({ button: 0, pointerId: 9, clientX, altKey: false, currentTarget: {}, stopPropagation() {}, preventDefault() {} });
  const hit = () => one(draw(), "data-film-slot-hit", 1);
  const from = slot(1).left + 10;
  hit().props.onPointerDown(event(from)); draw();
  hit().props.onPointerMove(event(from + 7 * pps)); tree = draw();
  assert.ok(one(tree, "data-film-slot", 1).props.style.left > slot(1).left + 6 * pps, "01 is being dragged");
  for (const number of [1, 2]) assert.equal(one(tree, "data-film-sound-wave", number).props.style.left, one(tree, "data-film-slot", number).props.style.left - 1.5, `${number}'s sound follows its slot's proposed place`);
  assert.equal(one(tree, "data-film-sound", 3).props.style.left, one(tree, "data-film-slot", 3).props.style.left, "and the silent take's frame with it");
  hit().props.onPointerCancel(event(from + 7 * pps));
  assert.deepEqual(writes, [], "reading the clips' sound and a cancelled drag write nothing");
});

test("mounted, with a voiceover and no song the clips play muted, and A1 and A2 say so", async (context) => {
  const project = { ...film(), voiceover: { name: "Narration", ref: ref("voice.wav"), durationSeconds: 15 } };
  const { draw } = await mount(context, project);
  const tree = draw();
  assert.equal(flat(one(tree, "data-film-song")), "No song. The voiceover is the film's sound; the clips play muted under it.");
  assert.equal(one(tree, "data-film-sound-lane").props["data-film-sound-lane"], "muted");
  assert.equal(flat(one(tree, "data-film-sound-label")), "A1 Clip sound muted under the voiceover Start the cut to mute");
  assert.equal(renderedNodes(one(tree, "data-film-monitor"), (node) => node.type === "video")[0].props.muted, true, "the monitor's clip is muted, as the lane says");
});

/**
 * A FILM WITH A CUT (step 3 of the clip-audio plan): each shot's picture on V1 with its linked sound on A1, as "Start from
 * the plan" makes it, and the cut's route played here by the cut's own pure history (`changeProjectEditor`), so every
 * request body is the one the real route would apply.
 */
/*
 * `gains`: each sound item's gain by id (n1, n2, n3), 1 when not named; `a1`: A1's own settings; `line`: shot 03's sound is
 * its line, on A5 · Dialogue; `newerTake`: shot 02's own take is a newer one than the cut plays.
 */
function cutFilm({ gains = {}, a1 = {}, line = false, newerTake = false, music = null } = {}) {
  const project = film();
  project.shots[1] = { ...project.shots[1], clip: ref(newerTake ? "s2-new.mp4" : "s2.mp4"), clipRunId: newerTake ? "c2-new" : "c2" };
  project.shots[2] = { ...project.shots[2], keyframe: ref("s3.png"), clip: ref("s3.mp4"), clipRunId: "c3", status: "completed" };
  const source = (n) => ({ id: `t${n}`, label: `Shot ${n}`, kind: "video", shotId: `s${n}`, hasAudio: true, ref: ref(`s${n}.mp4`), clipRunId: `c${n}`,
    sha256: String(n).repeat(64), byteLength: 1000, frameCount: 120, fpsNumerator: 24, fpsDenominator: 1 });
  const item = (id, n, trackId) => ({ id, sourceId: `t${n}`, trackId, startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0,
    gain: gains[id] ?? 1, opacity: 1, overlapFrames: 0, linkedId: `l${n}` });
  const track = (id, kind, order, label) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1 });
  const sequence = { version: 1, id: "cut", name: "First cut", fps: 24, width: 64, height: 36, sources: [1, 2, 3].map(source),
    tracks: [track("v1", "video", 0, "V1 · Picture"), { ...track("a1", "audio", 0, "A1 · Ambience"), ...a1 }, ...(line ? [track("a5", "audio", 4, "A5 · Dialogue")] : []),
      ...(music ? [{ ...track("a2", "audio", 1, "A2 · Music"), ...music }] : [])],
    instances: [...[1, 2, 3].flatMap((n) => [item(`p${n}`, n, "v1"), item(`n${n}`, n, line && n === 3 ? "a5" : "a1")]),
      ...(music ? [(({ linkedId: _linked, ...row }) => ({ ...row, sourceId: "song", outFrame: 48000 * 15 }))(item("m1", 1, "a2"))] : [])] };
  /* A song laid in the cut (Add sound): an audio source that belongs to no shot, the whole film long on A2. */
  if (music) sequence.sources = [...sequence.sources, { id: "song", label: "River of Light", kind: "audio", shotId: null, hasAudio: true, ref: ref("song.wav"), clipRunId: null,
    sha256: "9".repeat(64), byteLength: 1000, frameCount: 48000 * 20, fpsNumerator: 48000, fpsDenominator: 1 }];
  let serial = 0;
  const identity = () => ({ requestId: `request-${++serial}`, payloadSha256: "a".repeat(64), id: `entry-${serial}`, createdAt: "2026-11-19T00:00:00.000Z" });
  const server = { editor: changeProjectEditor(undefined, { action: "create", sequence }, identity()), gets: 0, posts: [] };
  const reading = () => { const cut = currentEditSequence(server.editor); return { editor: server.editor, sequence: cut, plan: planEditSequence(cut), expected: String(server.editor.revision).padStart(64, "0"), sources: [] }; };
  /** Another edit of the cut, made elsewhere (the Edit lens, another tab): this page has not seen it. */
  server.elsewhere = () => { server.editor = changeProjectEditor(server.editor, { action: "commands", label: "Rename", commands: [{ kind: "rename", name: "Second cut" }] }, identity()); };
  const takes = { s1: [{ ...run("c1", "clip", "2026-11-18T10:05:00.000Z", ref("s1.mp4")), sha256: "1".repeat(64), seconds: 5 }],
    s2: [{ ...run("c2", "clip", "2026-11-18T10:05:00.000Z", ref("s2.mp4")), sha256: "2".repeat(64), seconds: 4 }],
    s3: [{ ...run("c3", "clip", "2026-11-18T10:05:00.000Z", ref("s3.mp4")), sha256: "3".repeat(64), seconds: 6 }] };
  const answer = (method, path, body) => {
    const own = /^\/api\/projects\/p\/shots\/([^/]+)\/takes$/.exec(path);
    if (method === "GET" && own) return Response.json({ runs: takes[own[1]] ?? [] });
    if (path !== "/api/projects/p/edit-sequence") return null;
    if (method === "GET") { server.gets++; return Response.json(reading()); }
    server.posts.push(body);
    if (body.expected !== reading().expected) return Response.json({ error: "The sequence or its source bin changed. Reload before applying this edit." }, { status: 409 });
    server.editor = changeProjectEditor(server.editor, body.action === "commands" ? { action: "commands", label: body.label, commands: body.commands } : { action: body.action }, identity());
    return Response.json({ ...reading(), project: { ...project, editor: server.editor } });
  };
  return { project: { ...project, editor: server.editor }, server, answer };
}

test("mounted, with a cut each clip's speaker keeps or mutes its sound through the cut's own update, one edit; Undo and Redo are the cut's; the monitor mutes a muted clip", async (context) => {
  const { project, server, answer } = cutFilm();
  const { draw, runtime } = await mount(context, project, { answer });
  const settle = async (done) => { for (let i = 0; i < 80 && !done(draw()); i++) { await runtime.flushEffects(); await tick(); } assert.ok(done(draw()), "settled"); };
  const toggles = (tree) => nodes(tree, "data-film-sound-toggle").map((node) => `${node.props["data-film-sound-toggle"]}:${node.props["aria-pressed"]}`);
  let tree = draw();
  assert.deepEqual(toggles(tree), ["1:true", "2:true", "3:true"], "a speaker on each clip's sound, every one kept");
  assert.equal(one(tree, "data-film-sound-toggle", 2).props["aria-label"], "Shot 02's sound in the cut");
  assert.match(one(tree, "data-film-sound-toggle", 2).props.title, /^Kept in the cut\. Press to mute shot 02's sound: one edit, undoable\.$/);
  assert.equal(one(tree, "data-film-sound-start"), undefined, "with a cut the lane offers the presses, not the way to a cut");
  assert.equal(one(tree, "data-film-sound-all", "mute").props.disabled, false);
  assert.equal(one(tree, "data-film-sound-all", "keep").props.disabled, true, "nothing to keep: every clip's sound is kept");
  assert.equal(one(tree, "data-film-sound-undo"), undefined);
  assert.deepEqual(server.posts, [], "reading the cut writes nothing");

  /* One press: the cut is read, then its own `update` of shot 02's A1 item, gain 0, under the identity it read. */
  await clickRendered(one(draw(), "data-film-sound-toggle", 2));
  await settle((next) => one(next, "data-film-sound-toggle", 2)?.props["aria-pressed"] === false);
  assert.equal(server.gets, 1);
  assert.equal(server.posts.length, 1);
  const { requestId, ...sent } = server.posts[0];
  assert.match(requestId, /\S{8,}/);
  assert.deepEqual(sent, { action: "commands", label: "Mute shot 02's sound", commands: [{ kind: "update", instanceId: "n2", patch: { gain: 0 } }], expected: "1".padStart(64, "0") });
  assert.equal(server.editor.history.length, 2, "one entry in the cut's history");
  tree = draw();
  assert.deepEqual(toggles(tree), ["1:true", "2:false", "3:true"]);
  assert.equal(one(tree, "data-film-sound", 2).props["data-film-sound-cut"], "muted");
  assert.equal(flat(one(tree, "data-film-sound", 2)), "Muted");
  assert.equal(one(tree, "data-film-sound-wave", 2)?.props["data-film-sound-cut"], "muted", "its waveform is drawn faint");
  assert.match(one(tree, "data-film-sound-toggle", 2).props.title, /^Muted in the cut\. Press to keep shot 02's sound/);
  assert.equal(one(tree, "data-film-sound-undo").props["aria-label"], "Undo: Mute shot 02's sound");
  assert.equal(one(tree, "data-film-sound-all", "keep").props.disabled, false);

  /* The monitor plays shot 02 without its sound now; 01 still has its own. */
  const monitorMuted = () => renderedNodes(one(draw(), "data-film-monitor"), (node) => node.type === "video")[0]?.props.muted;
  await clickRendered(one(draw(), "data-film-slot-hit", 2));
  assert.equal(monitorMuted(), true, "the muted clip plays muted");
  await clickRendered(one(draw(), "data-film-slot-hit", 1));
  assert.equal(monitorMuted(), false, "a kept clip plays its sound");

  /* Undo is the cut's own undo; then Redo is its redo. */
  await clickRendered(one(draw(), "data-film-sound-undo", "undo"));
  await settle((next) => one(next, "data-film-sound-toggle", 2)?.props["aria-pressed"] === true);
  assert.deepEqual(server.posts.slice(1).map(({ requestId: _id, expected: _expected, ...body }) => body), [{ action: "undo" }]);
  assert.equal(server.editor.cursor, "entry-1");
  assert.equal(one(draw(), "data-film-sound-undo", "redo").props["aria-label"], "Redo: Mute shot 02's sound");
  await clickRendered(one(draw(), "data-film-sound-undo", "redo"));
  await settle((next) => one(next, "data-film-sound-toggle", 2)?.props["aria-pressed"] === false);
  assert.deepEqual(server.posts.slice(2).map(({ requestId: _id, expected: _expected, ...body }) => body), [{ action: "redo" }]);

  /* Mute all: every clip's sound that still plays, in one request and one entry. Then Keep all keeps them again. */
  await clickRendered(one(draw(), "data-film-sound-all", "mute"));
  await settle((next) => toggles(next).every((row) => row.endsWith(":false")));
  assert.deepEqual(server.posts.slice(3).map(({ requestId: _id, expected: _expected, ...body }) => body), [{ action: "commands", label: "Mute every clip's sound",
    commands: [{ kind: "update", instanceId: "n1", patch: { gain: 0 } }, { kind: "update", instanceId: "n3", patch: { gain: 0 } }] }]);
  assert.equal(one(draw(), "data-film-sound-all", "mute").props.disabled, true);
  await clickRendered(one(draw(), "data-film-sound-all", "keep"));
  await settle((next) => toggles(next).every((row) => row.endsWith(":true")));
  assert.deepEqual(server.posts.slice(4).map(({ requestId: _id, expected: _expected, ...body }) => body.commands.map((row) => `${row.instanceId}:${row.patch.gain}`)), [["n1:1", "n2:1", "n3:1"]]);
  assert.equal(server.editor.history.length, 4, "create, mute 02, mute all, keep all: undo and redo moved the cursor, not the history");
});

test("mounted, a song laid in the cut is on A2, and a lane whose whole track is muted says so and turns it on in one undoable edit", async (context) => {
  /* The Last Relay's cut (owner, 2026-12-09): A1 and A2 muted as whole tracks, so Keep all was inaudible and the song never
     played, and Editor mode had no press that reached either. */
  const { project, server, answer } = cutFilm({ a1: { muted: true }, music: { muted: true } });
  const { draw, runtime } = await mount(context, project, { answer });
  const settle = async (done) => { for (let i = 0; i < 80 && !done(draw()); i++) { await runtime.flushEffects(); await tick(); } assert.ok(done(draw()), "settled"); };
  let tree = draw();
  const song = one(tree, "data-film-cut-sound", "m1");
  assert.ok(song, "the cut's song is drawn on A2, not \"No song\"");
  assert.equal(one(tree, "data-film-song", "none"), undefined);
  assert.equal(song.props["data-silent"], "", "drawn silent");
  assert.match(song.props.title, /^River of Light · A2 · Music · .* · silent: A2 · Music is muted in the cut$/);
  assert.equal(nodes(tree, "data-film-cut-sound-player").length, 0, "a silent song loads nothing");
  assert.equal(one(tree, "data-film-track-switch", "music").props["aria-pressed"], false);
  assert.equal(flat(one(tree, "data-film-track-switch", "music")), "Track off · turn on");
  assert.equal(one(tree, "data-film-track-switch", "clip").props["aria-pressed"], false, "A1's whole track is off");
  assert.equal(one(tree, "data-film-sound-all", "keep"), undefined, "Keep all is not offered while it could not be heard");
  assert.deepEqual(server.posts, [], "reading writes nothing");

  /* Turn the music on: the cut is read, then one track-settings command under the identity it read. */
  await clickRendered(one(draw(), "data-film-track-switch", "music"));
  await settle((next) => one(next, "data-film-track-switch", "music")?.props["aria-pressed"] === true);
  assert.equal(server.posts.length, 1);
  const { requestId, ...sent } = server.posts[0];
  assert.match(requestId, /\S{8,}/);
  assert.deepEqual(sent, { action: "commands", label: "Turn on the music", commands: [{ kind: "track-settings", trackId: "a2", patch: { muted: false } }], expected: "1".padStart(64, "0") });
  tree = draw();
  assert.equal(one(tree, "data-film-cut-sound", "m1").props["data-silent"], undefined, "no longer silent");
  assert.equal(nodes(tree, "data-film-cut-sound-player").length, 1, "and the monitor has it to play");
  assert.equal(flat(one(tree, "data-film-track-switch", "music")), "Track on");
  assert.equal(one(tree, "data-film-sound-undo").props["aria-label"], "Undo: Turn on the music");

  /* Turn the clips' sound on: then A1 offers Mute all and Keep all again. */
  await clickRendered(one(draw(), "data-film-track-switch", "clip"));
  await settle((next) => !one(next, "data-film-track-switch", "clip"));
  assert.deepEqual(server.posts.slice(1).map(({ requestId: _id, expected: _expected, ...body }) => body),
    [{ action: "commands", label: "Turn on the clips' sound", commands: [{ kind: "track-settings", trackId: "a1", patch: { muted: false } }] }]);
  assert.ok(one(draw(), "data-film-sound-all", "mute"), "Mute all is back once the track plays");
  assert.equal(server.editor.history.length, 3, "create, music on, clips on: one entry each");
});

test("mounted, the lane's Undo never undoes an edit made after it: once the cut has moved on it is refused in words and nothing is sent", async (context) => {
  const { project, server, answer } = cutFilm();
  const { draw, runtime } = await mount(context, project, { answer });
  const settle = async (done) => { for (let i = 0; i < 80 && !done(draw()); i++) { await runtime.flushEffects(); await tick(); } assert.ok(done(draw()), "settled"); };
  await clickRendered(one(draw(), "data-film-sound-toggle", 1));
  await settle((next) => !!one(next, "data-film-sound-undo", "undo"));
  /* The cut is edited elsewhere after the mute; this page still shows the mute as the last edit. */
  server.elsewhere();
  const posted = server.posts.length, cursor = server.editor.cursor;
  await clickRendered(one(draw(), "data-film-sound-undo", "undo"));
  await settle((next) => /changed since/.test(flat(one(next, "data-film-proposal-summary") ?? "")));
  assert.equal(server.posts.length, posted, "no undo was sent");
  assert.equal(server.editor.cursor, cursor, "the later edit stands");
  assert.match(flat(one(draw(), "data-film-proposal-summary")), /The cut has changed since “Mute shot 01's sound”; undo it on the Edit lens, where its history is\./);
  assert.equal(one(draw(), "data-film-sound-undo"), undefined, "and the lane stops offering it");
});

/*
 * OWNER DECISION A.3 (2026-11-23): the artist hears the clip's sound as the cut will play it, and can hear a muted one.
 * The monitor plays each clip at the cut's level for it (the item's gain times its track's), and Listen plays the take the
 * cut froze over its sound's stretch at full level, through one player, writing nothing.
 */
test("mounted, with a cut the monitor plays each clip at its level in the cut, and Listen plays a muted clip's frozen take and writes nothing", async (context) => {
  const { project, server, answer } = cutFilm({ gains: { n1: 0, n2: 0.5, n3: 0 } });
  const { draw, runtime, writes } = await mount(context, project, { answer });
  const settle = async () => { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); await tick(); } return draw(); };
  const monitor = () => renderedNodes(one(draw(), "data-film-monitor"), (node) => node.type === "video")[0];
  const heard = () => [monitor().props.muted, monitor().props["data-film-monitor-volume"]];
  assert.deepEqual(heard(), [true, 0], "a sound the cut has muted plays muted");
  assert.equal(one(draw(), "data-film-sound-lane").props["data-film-sound-lane"], "cut");
  await clickRendered(one(draw(), "data-film-slot-hit", 2));
  assert.deepEqual(heard(), [false, 0.5], "one kept at half plays at half");
  /* The level is the media element's own volume, set on it whenever the level changes. */
  const element = { volume: 1, currentTime: 0, duration: 5, paused: true, pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); } };
  monitor().props.ref.current = element;
  await clickRendered(one(draw(), "data-film-slot-hit", 3)); await settle();
  assert.equal(element.volume, 0);
  await clickRendered(one(draw(), "data-film-slot-hit", 2)); await settle();
  assert.equal(element.volume, 0.5);
  assert.equal(one(draw(), "data-film-monitor-sound-note"), undefined, "the cut plays the shot's own take: nothing to say");

  /* Listen on shot 01, muted in the cut: its frozen take from its In to its Out, at full level, through the lane's one player. */
  const calls = [], player = { src: "", currentTime: -1, volume: 0.2, muted: true, paused: true,
    play() { calls.push("play"); this.paused = false; return Promise.resolve(); }, pause() { calls.push("pause"); this.paused = true; } };
  one(draw(), "data-film-sound-player").props.ref.current = player;
  assert.deepEqual(nodes(draw(), "data-film-sound-listen").map((node) => `${node.props["data-film-sound-listen"]}:${node.props["aria-pressed"]}`), ["1:false", "2:false", "3:false"]);
  await clickRendered(one(draw(), "data-film-sound-listen", 1));
  assert.equal(player.src, `/api/comfy/view?filename=s1.mp4&subfolder=tests&type=output&editSource=${"1".repeat(64)}#t=0.000,5.000`, "the exact take the cut froze, over its sound's stretch");
  assert.deepEqual([player.volume, player.muted, player.currentTime, calls], [1, false, 0, ["pause", "play"]], "at full level, whatever its level in the cut");
  assert.equal(one(draw(), "data-film-sound-listen", 1).props["aria-pressed"], true);
  await clickRendered(one(draw(), "data-film-sound-listen", 1));
  assert.equal(one(draw(), "data-film-sound-listen", 1).props["aria-pressed"], false, "a second press stops it");
  assert.deepEqual(calls, ["pause", "play", "pause"]);
  assert.equal(one(draw(), "data-film-sound-toggle", 1).props["aria-pressed"], false, "and the cut still has it muted");
  assert.deepEqual([server.posts, writes], [[], []], "listening and the monitor's level write nothing");
});

test("mounted, a shot whose sound is its line reads Line · A5 with no speaker, Keep all leaves it alone, and the monitor plays it at full level", async (context) => {
  const { project, server, answer } = cutFilm({ line: true, gains: { n1: 0, n2: 0 } });
  const { draw, runtime } = await mount(context, project, { answer });
  const settle = async (done) => { for (let i = 0; i < 80 && !done(draw()); i++) { await runtime.flushEffects(); await tick(); } assert.ok(done(draw()), "settled"); };
  let tree = draw();
  assert.equal(flat(one(tree, "data-film-sound", 3)), "Line · A5");
  assert.equal(one(tree, "data-film-sound", 3).props["data-film-sound-cut"], "line");
  assert.match(one(tree, "data-film-sound", 3).props.title, /the shot's line, on A5 · Dialogue: its level is that track's and its own, set on the Edit lens, never Keep or Mute\.$/);
  assert.deepEqual(nodes(tree, "data-film-sound-toggle").map((node) => node.props["data-film-sound-toggle"]), [1, 2], "no speaker on the line");
  assert.ok(one(tree, "data-film-sound-listen", 3), "but it can be heard");
  await clickRendered(one(draw(), "data-film-sound-all", "keep"));
  await settle((next) => nodes(next, "data-film-sound-toggle").every((node) => node.props["aria-pressed"] === true));
  assert.deepEqual(server.posts.map(({ requestId: _id, expected: _expected, ...body }) => body), [{ action: "commands", label: "Keep every clip's sound",
    commands: [{ kind: "update", instanceId: "n1", patch: { gain: 1 } }, { kind: "update", instanceId: "n2", patch: { gain: 1 } }] }], "Keep all is every clip's sound, never the line");
  await clickRendered(one(draw(), "data-film-slot-hit", 3));
  tree = draw();
  const video = renderedNodes(one(tree, "data-film-monitor"), (node) => node.type === "video")[0];
  assert.deepEqual([video.props.muted, video.props["data-film-monitor-volume"]], [false, 1], "the line plays at its own level");
});

test("mounted, the monitor says when the cut plays another take of the shot than the one on screen, and plays that take's level", async (context) => {
  const { project, answer } = cutFilm({ newerTake: true, gains: { n2: 0 } });
  const { draw } = await mount(context, project, { answer });
  await clickRendered(one(draw(), "data-film-slot-hit", 2));
  assert.equal(flat(one(draw(), "data-film-monitor-sound-note")), "The cut plays another take of this shot: this is that take's level");
  assert.equal(renderedNodes(one(draw(), "data-film-monitor"), (node) => node.type === "video")[0].props.muted, true, "muted there, so muted here");
  await clickRendered(one(draw(), "data-film-slot-hit", 1));
  assert.equal(one(draw(), "data-film-monitor-sound-note"), undefined);
});

test("the monitor's level is the cut's for that moment of the take: item gain times track gain, nothing where the Mixer silences it, full before a cut", () => {
  const clip = { id: "s1", clip: ref("s1.mp4"), clipRunId: "c1" };
  const at = (sequence, seconds = 1, bed = false) => filmEditorMonitorSound({ sequence, shot: clip, bed, sourceSeconds: seconds });
  assert.deepEqual(at(null), { volume: 1, note: null }, "before a cut, the clip with its sound");
  assert.deepEqual(at(null, 1, true), { volume: 0, note: null }, "or muted while a song or voiceover is the film's sound");
  const sequence = (a1 = {}, n1 = {}) => {
    const cut = currentEditSequence(cutFilm({ a1 }).server.editor);
    return { ...cut, instances: cut.instances.map((row) => row.id === "n1" ? { ...row, ...n1 } : row) };
  };
  assert.equal(at(sequence({ gain: 0.35 })).volume, 0.35, "a kept clip under a song's ambience gain plays at that gain");
  assert.equal(at(sequence({ gain: 0.5 }, { gain: 0.5 })).volume, 0.25);
  assert.equal(at(sequence({ gain: 2 })).volume, 1, "a track raised above full plays at full: the monitor cannot go louder");
  assert.equal(at(sequence({ muted: true })).volume, 0, "a track the Mixer mutes plays nothing");
  assert.equal(at(sequence({}, { gain: 0 }), 1, true).volume, 0, "under a bed, a muted clip stays muted");
  assert.equal(at(sequence({ gain: 0.35 }), 1, true).volume, 0.35, "and a kept one plays under it at its level, as the master mixes it");
  /* A split clip, half kept: the item that plays that moment of the take decides. */
  const split = [{ kind: "split", instanceId: "n1", atFrame: 60, newId: "n1b" }, { kind: "update", instanceId: "n1b", patch: { gain: 0 } }].reduce(applyEditSequenceCommand, sequence());
  assert.deepEqual([at(split, 1).volume, at(split, 3).volume], [1, 0]);
  const outside = currentEditSequence(cutFilm().server.editor);
  assert.deepEqual(filmEditorMonitorSound({ sequence: { ...outside, instances: outside.instances.filter((row) => !row.id.endsWith("1")) }, shot: clip, bed: false, sourceSeconds: 1 }),
    { volume: 1, note: "Not in the cut yet: its sound plays as the take has it" }, "a shot the cut does not play keeps the rule before a cut, and says so");
});

const hex = (digit) => digit.repeat(64);
const DIRECTION = { version: 1, exactInstruction: "She stands in the tunnel, the red light on her face.", inputs: [], treatment: { mode: "custom", text: "film" }, compositionText: "the tunnel",
  subjectText: "her", revision: hex("a"), acceptedAt: "2026-11-18T12:00:00.000Z" };
const words = (tree) => renderedNodes(tree, (node) => node.type === "textarea")[0];
const bound = (tree) => one(tree, "data-film-bound");

test("mounted, the bound instruction is the exact words with their hash; edited words are a draft until Bind, which uses the still direction's preview and accept, then offers the still again with its cost", async (context) => {
  const project = film();
  project.shots[1] = { ...project.shots[1], stillDirection: DIRECTION };
  const draft = { version: 1, composition: { source: "words", text: "the tunnel" }, identities: [], subjectText: "her", treatment: { mode: "custom", text: "film" }, exactInstruction: DIRECTION.exactInstruction };
  const accepted = { ...DIRECTION, exactInstruction: "She waits in the tunnel, listening.", revision: hex("b"), acceptedAt: "2026-11-19T09:00:00.000Z" };
  const answer = (method, path, body) => {
    if (path !== "/api/projects/p/shots/s2/still-direction" && path !== "/api/projects/p/shots/s2/keyframe/render/artist") return null;
    if (method === "GET") return Response.json({ draft, expected: hex("e"), reason: null });
    if (method === "POST" && path.endsWith("still-direction")) return Response.json({ preview: { expected: hex("e"), draft: body.draft, direction: { ...DIRECTION, exactInstruction: body.draft.exactInstruction }, previewSha256: hex("f") } });
    if (method === "PUT") return Response.json({ project: { ...project, shots: project.shots.map((row) => row.id === "s2" ? { ...row, stillDirection: accepted } : row) }, accepted });
    return Response.json({ shot: { ...project.shots[1], stillDirection: accepted, status: "queued" } });
  };
  const { draw, writes } = await mount(context, project, { answer });
  await clickRendered(one(draw(), "data-film-outline-shot", 2));
  await clickRendered(renderedButton(bound(draw()), "The still's words"));
  assert.equal(flat(one(draw(), "data-film-bound-words")), DIRECTION.exactInstruction, "the exact accepted words");
  assert.match(flat(one(draw(), "data-film-bound-hash")), /^sha256 [0-9a-f]{8}$/);
  assert.match(flat(bound(draw())), /Nothing is added at queue time/);

  words(draw()).props.onChange({ target: { value: "She waits in the tunnel, listening." } });
  assert.match(flat(one(draw(), "data-film-words-draft")), /Not bound yet\. The bound instruction above is what renders\./);
  assert.equal(flat(one(draw(), "data-film-bound-words")), DIRECTION.exactInstruction, "a draft changes nothing bound");
  assert.deepEqual(writes, []);

  await clickRendered(renderedButton(draw(), "Preview with its pictures"));
  assert.deepEqual(writes, [{ method: "POST", path: "/api/projects/p/shots/s2/still-direction", body: { expected: hex("e"), draft: { ...draft, exactInstruction: "She waits in the tunnel, listening." } } }],
    "the preview binds the artist's words verbatim, nothing added");
  await clickRendered(renderedButton(draw(), "Bind these words"));
  assert.deepEqual(writes[1], { method: "PUT", path: "/api/projects/p/shots/s2/still-direction", body: { expected: hex("e"), draft: { ...draft, exactInstruction: "She waits in the tunnel, listening." }, previewSha256: hex("f") } });
  const offer = one(draw(), "data-film-rerender");
  assert.equal(offer.props["data-film-rerender"], "still");
  assert.match(flat(offer), /The still is out of date: it was drawn from the earlier words\. Draw the still again GPU · 1 still/);
  assert.equal(writes.length, 2, "binding renders nothing");
  await clickRendered(renderedButton(offer, "Draw the still again"));
  assert.deepEqual(writes[2], { method: "POST", path: "/api/projects/p/shots/s2/keyframe/render/artist", body: { expectedDirectionRevision: hex("b") } }, "the labelled press draws one still from the bound revision");
});

test("mounted, the clip's words bind through the shot's own settings, and Animate it again is a new take through the shot's admission", async (context) => {
  const project = film();
  const answer = (method, path, body) => {
    if (method === "PATCH" && path === "/api/projects/p/shots/s1") return Response.json({ shot: { ...project.shots[0], ...body }, project: { ...project, shots: project.shots.map((row) => row.id === "s1" ? { ...row, ...body } : row) } });
    if (method === "POST" && path === "/api/projects/p/shots/render-all") return Response.json({ phase: "clips", admitted: [{ shotId: "s1", label: "Arrival", runId: "r9" }], refused: [], project: null });
    return null;
  };
  const { draw, writes } = await mount(context, project, { answer });
  assert.equal(flat(one(draw(), "data-film-bound-words")), "a shot", "the clip binds the shot's words exactly (its prompt, with no motion words of its own)");
  words(draw()).props.onChange({ target: { value: "She walks toward the viewer and stops." } });
  await clickRendered(renderedButton(draw(), "Bind these words"));
  assert.deepEqual(writes, [{ method: "PATCH", path: "/api/projects/p/shots/s1", body: { motionPrompt: "She walks toward the viewer and stops." } }]);
  await clickRendered(renderedButton(one(draw(), "data-film-rerender"), "Animate it again"));
  assert.equal(writes[1].method, "PATCH"); assert.deepEqual(Object.keys(writes[1].body), ["motionSeed"], "a fresh clip seed first (never the still's), said as a new take");
  assert.deepEqual(writes[2], { method: "POST", path: "/api/projects/p/shots/render-all", body: { phase: "clips", shotIds: ["s1"] } });
});

test("mounted, a slot's take stack is a non-modal popover of its takes, every new take a labelled press with its cost; a queued job cancels, and a bridge says why it cannot start", async (context) => {
  const project = film();
  const answer = (method, path, body) => {
    if (method === "PATCH" && path === "/api/projects/p/shots/s1") return Response.json({ shot: { ...project.shots[0], ...body }, project: null });
    if (method === "POST" && path === "/api/projects/p/shots/render-all") return Response.json({ phase: "clips", admitted: [{ shotId: "s1", label: "Arrival", runId: "r9" }], refused: [], project: null });
    if (method === "POST" && path === "/api/projects/p/shots/s3/render-stop") return Response.json({ stopped: true });
    return null;
  };
  const { draw, writes } = await mount(context, project, { answer, activeWork: [{ shotId: "s3", stage: "keyframe", status: "queued", runId: "q1" }] });
  assert.equal(flat(one(draw(), "data-film-slot-takes", 1)), "1/1", "the take count: the shot's take of how many");
  await clickRendered(one(draw(), "data-film-slot-takes", 1));
  const pop = () => one(draw(), "data-film-takes", 1);
  assert.ok(pop(), "the take stack opens");
  assert.equal(pop().props.role, "dialog");
  assert.ok(one(pop(), "data-take-stack"), "P4's take stack, read from the Runs");
  assert.match(flat(one(pop(), "data-film-op", "bridge")), /the film has no cut yet: start the cut from this bar first/, "P7's popovers start from the cut, and say so");
  assert.equal(renderedNodes(one(pop(), "data-film-op", "effects"), (node) => node.type === "button")[0].props.disabled, true);
  assert.doesNotMatch(flat(pop()), /Coming · needs a new lane/, "nothing in the stack is listed as coming");
  assert.equal(renderedNodes(pop(), (node) => node.props.component === "@/components/shot-retake-take:ShotRetakeTake").length, 1, "Retake a stretch is built: the shot's own panel, where it has a clip");
  assert.doesNotMatch(flat(pop()), /Extend .*Coming/, "Extend is built: the shot's own Make this shot longer, where it has a clip");
  assert.match(flat(pop()), /GPU · 1 clip · 5\.0 s/, "the new take's cost, before its press");
  assert.deepEqual(writes, [], "opening the stack writes nothing");
  await clickRendered(renderedButton(pop(), "Queue a new take · GPU"));
  assert.deepEqual(Object.keys(writes[0].body), ["motionSeed"], "the clip's own seed: a still seed would pin the clip's at its old value");
  assert.deepEqual(writes[1], { method: "POST", path: "/api/projects/p/shots/render-all", body: { phase: "clips", shotIds: ["s1"] } }, "one clip, through the shot's own admission");
  assert.match(flat(pop()), /Queued: a new take of 01\./);

  await clickRendered(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Cancel shot 03's still")[0]);
  assert.deepEqual(writes[2], { method: "POST", path: "/api/projects/p/shots/s3/render-stop", body: null }, "cancel is the shot's render-stop");

  await clickRendered(one(draw(), "data-film-join", 1));
  const card = one(draw(), "data-film-bridge-card", 1);
  assert.match(flat(card), /01 last .*02 first .*No bridge here .*the film has no cut yet/);
  assert.equal(writes.length, 3, "the bridge card writes nothing");
});

test("mounted, the hosted parts sit in their slots: the take section gets the shot, its lens and [ ] C as commands, and the film lanes are the timeline's Strip", async (context) => {
  const seen = [];
  const slots = {
    takeSection: (slot) => { seen.push(slot); return { type: "p", props: { "data-hosted-takes": slot.shot.id, children: `${slot.compareLens}:${slot.command?.action ?? "none"}:${"refusal" in slot.newTake ? "refused" : "open"}` } }; },
    lanes: () => ({ type: "p", props: { "data-hosted-lanes": "", children: "lanes" } }),
  };
  const { draw, keys, writes } = await mount(context, film(), { slots });
  const press = (key) => keys.get("keydown")({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: { tagName: "BODY", closest: () => null }, preventDefault() {} });
  assert.equal(flat(one(draw(), "data-hosted-takes")), "still:none:refused", "the take section, for the selected shot, at the Still lens; New take says why with no cut");
  press("]");
  assert.equal(flat(one(draw(), "data-hosted-takes")), "still:take-next:refused", "] asks the hosted Compare for the next take");
  seen.at(-1).onCommandDone(seen.at(-1).command.at);
  press("c");
  assert.equal(flat(one(draw(), "data-hosted-takes")), "still:compare:refused");
  assert.equal(one(draw(), "data-hosted-lanes"), undefined, "Tracks by default");
  await clickRendered(renderedButton(draw(), "Strip"));
  assert.ok(one(draw(), "data-hosted-lanes"), "Strip shows the film lanes in place of the tracks");
  assert.deepEqual(writes, []);
});

test("mounted, the playhead's head drags the playhead as the ruler under it does", async (context) => {
  const { draw, writes } = await mount(context, film());
  const pps = (nodes(draw(), "data-film-slot")[1].props.style.width + 3) / 4;
  const head = () => renderedNodes(draw(), (node) => node.props?.role === "slider" && node.props["aria-label"] === "Playhead")[0];
  assert.equal(typeof head().props.onPointerDown, "function", "the head answers a press (it sat over the ruler and answered nothing)");
  head().props.onPointerDown({ button: 0, clientX: 14 + 9.05 * pps, pointerId: 2, currentTarget: {} });
  assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:09:00", "pressed, it moves the playhead (snapped to the cut at 9 s)");
  head().props.onPointerMove({ buttons: 1, clientX: 14 + 12.5 * pps, pointerId: 2, currentTarget: {}, altKey: true });
  assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:12:12", "dragged, it follows the pointer (Alt: unsnapped)");
  head().props.onPointerMove({ buttons: 0, clientX: 14 + 2 * pps, pointerId: 2, currentTarget: {} });
  assert.equal(flat(one(draw(), "data-film-timecode")), "00:00:12:12", "released, it stays");
  assert.deepEqual(writes, []);
});

test("mounted with a lens view, a Board, Still or Motion chip shows its lens and Edit the whole film; Whole film | Lens still switches by hand", async (context) => {
  const { draw, state } = await mount(context, film(), { lensView: { type: "p", props: { "data-hosted-lens": "", children: "the lens" } } });
  const shown = () => one(draw(), "data-film-editor").props["data-film-editor-view"];
  const chip = (lens) => renderedNodes(draw(), (node) => node.type === "button" && node.props["data-film-lens"] === lens)[0];
  assert.equal(shown(), "film", "the whole film first");
  for (const lens of ["board", "still", "motion"]) {
    await clickRendered(chip(lens));
    assert.equal(state.lens, lens);
    assert.equal(state.views.at(-1), "lens", `the ${lens} chip asks its host for the lens`);
    assert.equal(shown(), "lens", `and the ${lens} lens is on screen without a second press`);
    assert.ok(one(draw(), "data-hosted-lens"));
  }
  await clickRendered(chip("edit"));
  assert.equal(state.lens, "edit");
  assert.equal(state.views.at(-1), "film");
  assert.equal(shown(), "film", "Edit returns to the whole film");
  await clickRendered(renderedButton(draw(), "Lens"));
  assert.equal(shown(), "lens", "by hand");
  assert.deepEqual([state.lens, state.views.at(-1)], ["edit", "lens"]);
  await clickRendered(renderedButton(draw(), "Whole film"));
  assert.equal(shown(), "film");
  assert.equal(renderedNodes(draw(), (node) => node.type === "button" && flat(node) === "Editor").length, 0, "where the film is now is a lit label, not a button that does nothing");
  assert.equal(renderedNodes(draw(), (node) => node.props?.["aria-current"] === "true" && flat(node) === "Editor").length, 1);
});

/* ─── THE MONITOR IN ITS OWN WINDOW (owner, 2026-12-09: "popping the video out ... put it on another screen and still
   work in the editor ... retakes ... inside the popout") ─── */

/** An empty same-origin window as `window.open("")` gives one: a document to fill, its listeners, close and focus. */
function fakePopout() {
  const listeners = [];
  const element = (tag) => ({ tag, attributes: {}, style: {}, className: "", setAttribute(name, value) { this.attributes[name] = value; } });
  const popout = {
    closed: false, focused: 0, innerWidth: 1600, innerHeight: 900, listeners,
    document: { title: "", documentElement: { style: {}, setAttribute() {} }, head: { replaceChildren() {} }, body: { style: {}, className: "", children: [], replaceChildren(...nodes) { this.children = nodes; } }, createElement: element },
    addEventListener(name, fn) { listeners.push([name, fn]); },
    close() { this.closed = true; for (const [name, fn] of listeners) if (name === "pagehide") fn(); },
    focus() { this.focused += 1; },
  };
  return popout;
}

test("mounted, Pop out moves the monitor and its transport into their own window, with the take stack there; its close or Bring it back docks them", async (context) => {
  const { project, answer } = cutFilm();
  const { draw, runtime } = await mount(context, project, { answer });
  const settle = async (done) => { for (let i = 0; i < 80 && !done(draw()); i++) { await runtime.flushEffects(); await tick(); } assert.ok(done(draw()), "settled"); };
  const opened = [], popout = fakePopout();
  globalThis.window.open = (...args) => { opened.push(args); return popout; };
  const portal = (tree) => renderedNodes(tree, (node) => node.props?.component === "@/components/editor/film-editor-popout-portal:FilmEditorPopoutPortal")[0];
  let tree = draw();
  assert.equal(nodes(tree, "data-film-monitor").length, 1, "one monitor, in the Editor");
  assert.equal(portal(tree), undefined);

  await clickRendered(one(tree, "data-film-popout-open"));
  await settle((next) => !!portal(next));
  assert.deepEqual(opened.map(([url, name, features]) => [url, name, /popup/.test(features)]), [["", "zb-film-monitor", true]], "one empty popup window, by name");
  tree = draw();
  const target = portal(tree).props.target;
  assert.equal(target.attributes["data-film-popout"], "", "the element the monitor renders into");
  assert.equal(popout.document.body.children[0], target, "it is the pop-out's whole body");
  assert.match(target.className, /\bzb-fe\b/, "carrying the Editor's classes, so its styles apply");
  assert.match(popout.document.title, /Deep Core · monitor/);
  assert.equal(nodes(tree, "data-film-monitor").length, 1, "still one monitor: it moved, it was not copied");
  assert.equal(nodes(portal(tree), "data-film-monitor").length, 1, "and it is in the pop-out");
  assert.equal(nodes(portal(tree), "data-film-play").length, 1, "with its transport");
  assert.ok(one(tree, "data-film-popped"), "the Editor says where the monitor went");
  assert.ok(popout.listeners.some(([name]) => name === "keydown"), "the Editor's keys work there");

  /* The take stack opens inside the pop-out, placed in its window. */
  await one(portal(draw()), "data-film-popout-takes").props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 900, top: 40, bottom: 72 }) } });
  await settle((next) => nodes(portal(next), "data-film-takes").length === 1);
  assert.equal(nodes(draw(), "data-film-takes").length, 1, "only there");

  /* Show it brings the window forward; Bring it back closes it and the monitor docks. */
  await clickRendered(one(draw(), "data-film-popout-show"));
  assert.equal(popout.focused, 1);
  await clickRendered(one(draw(), "data-film-popout-back"));
  await settle((next) => !portal(next));
  assert.equal(popout.closed, true);
  assert.equal(nodes(draw(), "data-film-monitor").length, 1, "the monitor is back in the Editor");
  assert.equal(one(draw(), "data-film-popped"), undefined);

  /* Its own close docks it too. */
  await clickRendered(one(draw(), "data-film-popout-open"));
  await settle((next) => !!portal(next));
  popout.closed = false;
  popout.close();
  await settle((next) => !portal(next));
});

test("mounted, a blocked pop-out says how to allow it and leaves the monitor where it is", async (context) => {
  const { project, answer } = cutFilm();
  const { draw, runtime } = await mount(context, project, { answer });
  globalThis.window.open = () => null;
  await clickRendered(one(draw(), "data-film-popout-open"));
  for (let i = 0; i < 10; i++) { await runtime.flushEffects(); await tick(); }
  assert.match(flat(one(draw(), "data-film-popout-refusal")), /blocked the pop-out window\. Allow pop-ups for this site/);
  assert.equal(nodes(draw(), "data-film-monitor").length, 1);
  assert.equal(one(draw(), "data-film-popped"), undefined);
});
