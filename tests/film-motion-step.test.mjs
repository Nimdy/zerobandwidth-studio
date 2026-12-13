import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { directorProgram } from "@/lib/director/program";

/*
 * THE DIRECTOR LEADS MOTION, AS IT LEADS STILL (owner, 2026-11-18, on a 17-shot film: a new user was lost on Still
 * until the Director led it, and Motion still opened on a form). The words below are that film's own motion words,
 * as its shot list wrote them: most are clean, shot 8 carries a negation and shot 15 asks for breathing.
 */
const { filmMotionStep, filmMotionWords } = await import("@/lib/director/film-motion-step");

const CLEAN = "She walks forward through the damp passage until her pace slows near the distant railings. The walls ripple with thick liquid motion. Suspended dust drifts slowly through the unlit atmosphere. The view pushes slowly in toward the iron railings.";
const SHOT_8 = "She raises her arm and moves her fingers forward until they hover just above the warm surface. Surface splits catch the steady practical light. The cylinder holds its shape without movement. The view pulls slowly back from the carved stone bench.";
const SHOT_15 = "She relaxes her stance until her breathing matches the ambient hum. Light intensity drops to a steady pulse. Dormant signals transition to active maintenance. The view pushes slowly in toward the carved stone bench.";

const ref = (filename) => ({ filename, subfolder: "fixture", type: "output" });
const shot = (index, fields = {}) => ({ ...mkShot({ id: `s${index}`, index, label: `Label ${index}`, keyframe: ref(`s${index}.png`) }), motionPrompt: CLEAN, castMemberIds: ["c1"], ...fields });
const film = (shots) => ({ ...mkProject(shots), castDescriptors: { c1: { name: "Bandwidth", description: "" } } });
const codes = (project, row) => filmMotionWords(project, row).warnings.map(warning => warning.code);

test("the motion words are exactly what the clip binds, and each measured mark is quoted with its reason", () => {
  const at = (text, fields = {}) => { const row = shot(1, { motionPrompt: text, ...fields }); return [film([row]), row]; };
  assert.deepEqual(codes(...at(CLEAN)), [], "the film's clean words carry no mark");
  const eight = filmMotionWords(...at(SHOT_8));
  assert.equal(eight.text, SHOT_8, "the words are the shot's own, never rewritten");
  assert.deepEqual(eight.warnings.map(warning => [warning.code, warning.match]), [["negation", "without movement"]]);
  assert.deepEqual(filmMotionWords(...at(SHOT_15)).warnings.map(warning => [warning.code, warning.match]), [["breathing", "breathing"]]);
  assert.deepEqual(codes(...at("Locked-off tripod shot. She turns toward the railings.")), ["camera-equipment", "stillness"], "equipment and a stillness request");
  const camera = filmMotionWords(...at("The camera pushes in toward the iron railings."));
  assert.deepEqual(camera.warnings.map(warning => [warning.code, warning.match]), [["camera-equipment", "camera"]], "the shot writer's own list names the camera itself");
  assert.match(camera.warnings[0].why, /drawn into the frame/);
  const relation = filmMotionWords(...at("The view tilts up, ending on what stands above the opening frame."));
  assert.deepEqual(relation.warnings.map(warning => [warning.code, warning.match]), [["relational-destination", "what stands"]]);
  assert.match(relation.warnings[0].why, /Name furniture the still already shows/);
  assert.deepEqual(codes(...at("A figure walks toward the railings.")), ["figure"]);
  assert.deepEqual(codes(...at("Bandwidth walks toward the railings.")), ["motion-prompt-names-character"], "a name is sung");
  for (const text of ["Her figure is lit from the side.", "She wears a figure-hugging black dress.", "The view arcs slowly around her toward the carved stone bench."]) assert.deepEqual(codes(...at(text)), [], text);
  for (const warning of filmMotionWords(...at("Locked-off tripod shot. A figure looks at what stands above.")).warnings) assert.doesNotMatch(warning.why, /§/, "no section citations in what the artist reads");
  assert.match(filmMotionWords(...at("[Tags]: tunnel [Target]: a woman")).refused, /composed IMAGE prompt/, "what the clip route refuses is said before the press");
  assert.match(filmMotionWords(...at("", { prompt: "" })).refused, /no motion words yet/);
  assert.equal(filmMotionWords(...at(null, { prompt: "She waits by the railings." })).text, "She waits by the railings.", "without motion words a clip binds the still's words, as the clip lane reads them");
});

test("the motion step follows the open shot from its still through its words, its clip and the next shot, to Edit", () => {
  const fresh = [1, 2, 3].map(index => shot(index));
  let step = filmMotionStep(film(fresh), "s2");
  assert.equal(step.kind, "render"); assert.equal(step.shot.id, "s2");
  assert.equal(step.next.id, "s3", "the next shot without a clip follows the open one");
  assert.equal(step.rendered, 0); assert.equal(step.total, 3);
  assert.equal(step.title, "Shot 2 · Label 2 is ready to render");
  assert.equal(filmMotionStep(film([fresh[0], { ...fresh[1], motionPrompt: SHOT_15 }, fresh[2]]), "s2").kind, "words", "marked words are for the artist to read");
  step = filmMotionStep(film([fresh[0], { ...fresh[1], keyframe: null }, fresh[2]]), "s2");
  assert.equal(step.kind, "still"); assert.equal(step.title, "Shot 2 needs its still first");
  step = filmMotionStep(film([fresh[0], { ...fresh[1], status: "queued", stage: "keyframe", keyframe: null }, fresh[2]]), "s2");
  assert.equal(step.kind, "still"); assert.match(step.title, /still is being drawn/);
  step = filmMotionStep(film([fresh[0], { ...fresh[1], status: "rendering", stage: "clip" }, fresh[2]]), "s2");
  assert.equal(step.kind, "rendering"); assert.match(step.body, /shot 3/);
  step = filmMotionStep(film([fresh[0], { ...fresh[1], clip: ref("s2.mp4") }, fresh[2]]), "s2");
  assert.equal(step.kind, "rendered"); assert.equal(step.next.id, "s3"); assert.equal(step.rendered, 1);
  assert.match(step.body, /right person.*overshoot.*hands/);
  step = filmMotionStep(film([fresh[0], { ...fresh[1], status: "failed", stage: "clip", error: "The guardian refused the load." }, fresh[2]]), "s2");
  assert.equal(step.kind, "render"); assert.equal(step.failed, "The guardian refused the load.");
  step = filmMotionStep(film([fresh[0], { ...fresh[1], clip: ref("s2.mp4") }, { ...fresh[2], clip: ref("s3.mp4") }]), "s3");
  assert.equal(step.next.id, "s1", "past the last shot, it wraps to the first clip missing");
  step = filmMotionStep(film([fresh[0], fresh[1], { ...fresh[2], keyframe: null }]), "s2");
  assert.equal(step.next.id, "s1", "the next shot is one that can move now, before one still waiting on its still");
  step = filmMotionStep(film(fresh.map(row => ({ ...row, clip: ref(`${row.id}.mp4`) }))), "s1");
  assert.equal(step.kind, "done"); assert.equal(step.title, "All 3 clips are rendered");
  assert.equal(filmMotionStep(film([]), null), null);
});

/* ------------------------------------------------------------------------------------------------- the mounted card */

const words = node => renderedText(node).replace(/\s+/g, " ").trim();
const button = (tree, pattern) => renderedNodes(tree, node => node.type === "button" && pattern.test(words(node)))[0];
const NO_REQUEST = (method, url) => { throw new Error(`unexpected ${method} ${url}`); };

async function mount(t, { shots, selected, routes, board = null }) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-motion-step"] });
  t.after(() => runtime.dispose());
  const { FilmMotionStep } = await runtime.load("@/components/director/film-motion-step");
  const requests = [], updates = [], picked = [], stages = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    return Response.json(routes(method, url, body));
  });
  const project = board ? { ...film(shots), storyboardBoard: board } : film(shots);
  const draw = () => runtime.render(FilmMotionStep, { project, selectedShotId: selected,
    onSelectShot: id => picked.push(id), onProjectUpdated: next => updates.push(next), onOpenStage: stage => stages.push(stage) });
  async function until(pattern) {
    for (let tick = 0; tick < 200; tick += 1) {
      draw(); await runtime.flushEffects();
      if (pattern.test(words(draw()))) return draw();
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.match(words(draw()), pattern);
  }
  return { project, requests, updates, picked, stages, until, draw };
}

test("mounted, the card shows the shot's still and the exact words its clip binds, and one press renders one clip from them through the clip route", async t => {
  const page = await mount(t, { shots: [shot(1), shot(2, { label: "Tactile Navigation" }), shot(3)], selected: "s2",
    routes: (method, url) => {
      if (url === "/api/comfy/render") return { promptId: "prompt-1", stage: "clip", jobId: "job-1" };
      if (url === "/api/projects/p" && method === "GET") return { project: film([shot(1), shot(2, { status: "queued", stage: "clip" }), shot(3)]) };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  const tree = page.draw();
  assert.equal(words(renderedNodes(tree, node => node.props?.["data-film-motion-words"] !== undefined)[0]), CLEAN, "the exact saved words");
  assert.ok(renderedNodes(tree, node => node.type === "img" && /s2\.png/.test(node.props.src)).length, "the still it moves");
  assert.equal(renderedNodes(tree, node => node.props?.["data-motion-warning"] !== undefined).length, 0);
  await clickRendered(button(tree, /^Use these words and render it · 1 clip on the GPU$/));
  assert.deepEqual(page.requests.map(row => [row.method, row.url, row.body]), [
    ["POST", "/api/comfy/render", { projectId: "p", shotId: "s2", stage: "clip", skipFree: false, lane: "ltx-template-reference" }],
    ["GET", "/api/projects/p", null],
  ], "nothing is accepted or rewritten: one clip from the saved words, then the project read back");
  assert.equal(page.updates.at(-1).shots.find(row => row.id === "s2").status, "queued");
});

test("mounted, marked words show each mark and its reason; Change the words myself goes to the shot's own words box; skipping writes nothing", async t => {
  const page = await mount(t, { shots: [shot(1), shot(2, { motionPrompt: SHOT_15 }), shot(3)], selected: "s2", routes: NO_REQUEST });
  const tree = page.draw();
  assert.match(words(renderedNodes(tree, node => node.props?.["data-motion-warning"] === "breathing")[0]), /“ ?breathing ?”: "Breathing" renders heavy, distracting breaths/);
  assert.equal(button(tree, /^Use these words and render it/).props.disabled, false, "a mark warns; the artist reading it may still render");
  const box = { scrolled: null, focused: null, clicked: 0, click() { this.clicked += 1; }, scrollIntoView(options) { this.scrolled = options; }, focus(options) { this.focused = options; } };
  const asked = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { querySelector: selector => { asked.push(selector); return box; } } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "document", original); else delete globalThis.document; });
  await clickRendered(button(tree, /^Change the words myself$/));
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(asked, ["details[data-motion-hand-controls]", 'button[data-motion-tab="words"]', "textarea[data-motion-words]"], "the By hand fold opens first, then its words tab, then its words box");
  assert.equal(box.clicked, 1, "the words tab is chosen");
  assert.deepEqual([box.scrolled?.block, box.focused?.preventScroll], ["center", true]);
  await clickRendered(button(tree, /^Skip to shot 3$/));
  assert.deepEqual(page.picked, ["s3"]);
  assert.deepEqual(page.requests, [], "reading the words writes nothing");
});

test("mounted, a shot without a still is pointed back to Still, and no clip can start", async t => {
  const page = await mount(t, { shots: [shot(1), shot(2, { keyframe: null }), shot(3)], selected: "s2", routes: NO_REQUEST });
  const tree = page.draw();
  assert.equal(button(tree, /^Use these words/), undefined);
  await clickRendered(button(tree, /^Open Still$/));
  assert.deepEqual(page.stages, ["still"]);
  assert.deepEqual(page.requests, []);
});

test("mounted, a rendered shot goes on to the next shot, or renders one more clip from the same words", async t => {
  const page = await mount(t, { shots: [shot(1), shot(2, { clip: ref("s2.mp4") }), shot(3, { label: "Dormant Signals" })], selected: "s2",
    routes: (method, url) => url === "/api/comfy/render" ? { promptId: "prompt-2", stage: "clip" } : { project: film([shot(1), shot(2, { clip: ref("s2.mp4"), status: "queued", stage: "clip" }), shot(3)]) } });
  const tree = page.draw();
  await clickRendered(button(tree, /^Next: shot 3 · Dormant Signals$/));
  assert.deepEqual(page.picked, ["s3"]);
  await clickRendered(button(tree, /^Render it again · 1 clip on the GPU$/));
  assert.deepEqual(page.requests.map(row => [row.method, row.url, row.body?.shotId ?? null]), [["POST", "/api/comfy/render", "s2"], ["GET", "/api/projects/p", null]]);
});

test("mounted, once every shot has its clip the card opens Edit", async t => {
  const page = await mount(t, { shots: [1, 2, 3].map(index => shot(index, { clip: ref(`s${index}.mp4`) })), selected: "s3", routes: NO_REQUEST });
  await clickRendered(button(page.draw(), /^Open Edit$/));
  assert.deepEqual(page.stages, ["edit"]);
});

test("mounted, the remaining clips are reviewed together: one render-all call for the shots whose words carry no mark, never one that needs the artist or has no still", async t => {
  const page = await mount(t, {
    shots: [shot(1, { clip: ref("s1.mp4") }), shot(2, { label: "Tactile" }), shot(3, { label: "Fading", motionPrompt: SHOT_15 }), shot(4, { label: "Approach", keyframe: null }), shot(5, { label: "New Status" })],
    selected: "s2",
    routes: (method, url, body) => {
      if (url === "/api/projects/p/shots/render-all") return { phase: "clips", admitted: body.shotIds.map(shotId => ({ shotId, label: shotId, runId: `run-${shotId}` })), refused: [], project: null };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  await clickRendered(button(page.draw(), /^Review all 4 remaining clips$/));
  const tree = await page.until(/2 ready to render · 1 needs your look first · 1 without a still/);
  const state = id => renderedNodes(tree, node => node.props?.["data-batch-shot"] === id)[0];
  assert.match(words(state("s3")), /Shot 3 · Fading needs your look .*“ ?breathing ?”.*Left out of this batch/);
  assert.match(words(state("s4")), /Shot 4 · Approach needs its still first Left out: a clip moves the shot's still/);
  assert.match(words(state("s2")), new RegExp(`Shot 2 · Tactile ready ${CLEAN.slice(0, 40)}`));
  /* The time the press costs, said before it (owner, 2026-12-06: "this is to be expected"): two 6 s clips, one after another. */
  assert.equal(words(renderedNodes(tree, node => node.props?.["data-film-render-time"] !== undefined)[0]),
    "These 2 clips render one at a time, in about 11 min on the DGX Spark: a 5 s shot about 6 min, 8 s about 8 min, 10 s about 10 min, 16 s about 17 min, 19 s about 23 min. That is expected.");
  await clickRendered(button(tree, /^Render these 2 · 2 clips on the GPU$/));
  await page.until(/2 clips queued; they render one at a time .* Left for you: shot 3, shot 4\./);
  assert.deepEqual(page.requests.map(row => [row.method, row.url, row.body]), [
    ["POST", "/api/projects/p/shots/render-all", { phase: "clips", shotIds: ["s2", "s5"] }],
  ], "one batch, in film order, of the two shots whose words carry no mark");
});

test("led by the Director, the motion deck keeps Animate all but leaves the bright press to the step card", async t => {
  const runtime = await componentRuntime({ clientModules: ["@/components/project-render-queue"] }); t.after(() => runtime.dispose());
  const { ProjectRenderQueue } = await runtime.load("@/components/project-render-queue");
  const project = film([shot(1), shot(2)]);
  const controller = { busy: null, watch: null, landed: 0, failed: [], refused: [], summary: null, run: async () => null };
  const bright = tree => /\bbg-accent text-bg\b/.test(String(button(tree, /^Animate all \(2\)$/).props.className));
  const led = runtime.render(ProjectRenderQueue, { project, onProjectUpdated() {}, only: "clips", controller, ledByDirector: true });
  assert.ok(button(led, /^Animate all \(2\)$/), "the batch verb stays");
  assert.equal(bright(led), false);
  assert.equal(bright(runtime.render(ProjectRenderQueue, { project, onProjectUpdated() {}, only: "clips", controller })), true, "alone, it is the page's press");
});

/* The Director's panel on Motion: the step card's shot in one line, the production record folded under it. */
test("mounted on Motion, the Director's panel names the motion step card's shot and folds its production record", async context => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const SHA = "a".repeat(64);
  const project = { ...film([1, 2, 3].map(index => shot(index, { label: ["Descent", "Tactile Navigation", "Dormant Signals"][index - 1], ...(index === 1 ? { clip: ref("s1.mp4") } : {}) }))), id: "film-p",
    kind: "visual", song: null, targetDurationSeconds: 120, treatment: "Bandwidth walks the tunnels.", brief: "",
    directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: SHA, sourceSha: SHA, userMessageId: "u1", requestId: "r1", adoptedAt: "2026-11-16T09:00:00.000Z", planningJobId: "j" } };
  const GENERIC = "Some clips are still missing. Review the current outputs and recorded jobs before authorizing further generation.";
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: null,
    production: { stillCount: 3, clipCount: 1, nextStep: GENERIC, shots: project.shots.map(row => ({ id: row.id, label: row.label, index: row.index, still: row.keyframe, clip: row.clip })) } } };
  context.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (path === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (path === "/api/projects/film-p") return Response.json({ project });
    return Response.json({});
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const panel = tab => () => runtime.render(() => ({ type: DirectorChat, props: { project, selectedShot: project.shots[1], onClearSelection() {}, onProjectUpdated() {}, showHeader: false,
    filmCard: tab ? { stages: [], program: directorProgram(project, [], { planningStages: [] }), tab } : null } }), {});
  const settle = async draw => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise(resolve => setImmediate(resolve)); } return draw(); };
  const motion = await settle(panel("motion"));
  /* The panel's one strip names the same step and takes the artist to it; the production record is under its Details. */
  const strip = tree => renderedNodes(tree, node => node.props?.["data-director-now"] !== undefined)[0];
  assert.match(words(strip(motion)), /^Your turn Shot 2 · Tactile Navigation is ready to render Show me/);
  const recordIn = tree => renderedNodes(renderedNodes(tree, node => node.props?.["data-director-details"] !== undefined)[0], node => node.props?.["aria-label"] === "Current production review").length;
  assert.equal(recordIn(motion), 1, "the production record stays one press away");
  assert.equal(renderedNodes(motion, node => node.props?.["aria-label"] === "Current production review").length, 1, "and nowhere else");
  const elsewhere = await settle(panel(null));
  assert.equal(strip(elsewhere).props["data-director-now"], "ready", "without a step on the page the panel asks for nothing");
});

test("a Film shot planned from its board panel changes its words on Board, where the shot route lets them change; a shot of no panel keeps its own box", async t => {
  const board = { panels: [{ id: "panel-2", sketchPrompt: "Words.", plan: { composedSha256: "planned" } }] };
  const page = await mount(t, { shots: [shot(1), shot(2, { storyboardPanelId: "panel-2" }), shot(3)], selected: "s2", routes: NO_REQUEST, board });
  const tree = page.draw();
  assert.equal(renderedNodes(tree, node => node.type === "button" && /^Change the words myself$/.test(words(node))).length, 0, "no box press that the shot route would refuse");
  await clickRendered(button(tree, /^Change the words on its board panel$/));
  assert.deepEqual(page.stages, ["board"]);
  assert.deepEqual(page.requests, [], "opening Board writes nothing");
});

test("mounted, a Motion card with every clip rendered names the step the film is on, Edit, as the Director's header does", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-motion-step", "@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmMotionStep } = await runtime.load("@/components/director/film-motion-step");
  t.mock.method(globalThis, "fetch", async (url, options = {}) => { throw new Error(`unexpected ${options.method ?? "GET"} ${url}`); });
  const draw = shots => words(runtime.render(FilmMotionStep, { project: film(shots), selectedShotId: "s1",
    onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} }));
  assert.match(draw([shot(1), shot(2), shot(3)].map(row => ({ ...row, clip: ref(`${row.id}.mp4`) }))), /Step 7 of 7 · Edit · 3 of 3 rendered/);
  assert.match(draw([shot(1), shot(2), shot(3)]), /Step 6 of 7 · Motion · 0 of 3 rendered/, "while clips are still to render, the card stays on Motion");
});

/* Owner, 2026-12-07, of Motion, paraphrased: a new user who knows nothing yet scrolls through options for ages, unsure what
   to do; there is no by-hand option; the modal is completely basic. */
test("mounted, Motion leads with every shot of the film, plays the open shot's clip large, opens By hand in one press, and the viewer's Render renders the shot it shows", async t => {
  const target = new EventTarget();
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: Object.assign(target, { setTimeout }) });
  t.after(() => { if (original) Object.defineProperty(globalThis, "window", original); else delete globalThis.window; });
  const shots = [shot(1, { clip: ref("s1.mp4") }), shot(2, { label: "Tactile" }), shot(3, { keyframe: null }), shot(4, { status: "queued", stage: "clip" })];
  const page = await mount(t, { shots, selected: "s1",
    routes: (method, url) => url === "/api/comfy/render" ? { promptId: "prompt-2", stage: "clip" } : { project: film(shots) } });
  const tree = page.draw();
  await page.until(/Rendering your clips · 1 of 4 done/);
  const frame = id => renderedNodes(tree, node => node.props?.["data-motion-frame"] === id)[0];
  assert.deepEqual(["s1", "s2", "s3", "s4"].map(id => frame(id).props["data-motion-frame-state"]), ["clip", "ready", "no-still", "queued"], "each shot says where it is");
  assert.match(String(renderedNodes(tree, node => node.props?.["data-film-motion-clip"] !== undefined)[0].props.src), /s1\.mp4/, "the open shot's clip plays large");
  assert.equal(renderedNodes(tree, node => node.props?.["data-film-motion-batch"] !== undefined).length, 0, "the sheet, not a list of forms");
  const fold = { open: false, scrolled: null, scrollIntoView(options) { this.scrolled = options; } };
  const documentWas = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { querySelector: selector => selector === "details[data-motion-hand-controls]" ? fold : null } });
  t.after(() => { if (documentWas) Object.defineProperty(globalThis, "document", documentWas); else delete globalThis.document; });
  await clickRendered(button(tree, /^Change it by hand$/));
  assert.deepEqual([fold.open, fold.scrolled?.block], [true, "start"], "the shot's own Motion room, unfolded and in view");
  assert.deepEqual(page.requests, [], "opening it writes nothing");
  window.dispatchEvent(new CustomEvent("zb:zoom-action", { detail: { action: "render", key: "s2" } }));
  await page.until(/Rendering your clips/);
  for (let tick = 0; tick < 50 && page.requests.length < 2; tick += 1) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(page.requests.map(row => [row.method, row.url, row.body?.shotId ?? null]), [["POST", "/api/comfy/render", "s2"], ["GET", "/api/projects/p", null]],
    "the viewer's Render, for the shot it showed: one clip through the clip route");
  assert.deepEqual(page.picked, ["s2"], "and that shot opens");
});
