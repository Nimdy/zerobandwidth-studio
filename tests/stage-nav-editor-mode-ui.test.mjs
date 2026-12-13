/**
 * ONE HEADER, ONE REEL, AND AN EDITOR MODE WHOSE STAGE CHIPS DO SOMETHING (owner, 2026-11-22: "the brief look reference
 * board nav bar is completely off from all the other pages... it should all match... when sources is toggled it overlaps
 * the left side renders... in Editor Mode... board still motions edit nav areas do not do [anything]... I understand lens has to
 * be toggled but it doesn't auto toggle if that is the expectation").
 *
 * Held here, mounted:
 *   1. the project header and the stage reel are the same layout on every stage, Edit's cut included: the same actions,
 *      in the same order, at the same size, and Editor mode is always there, disabled with its reason where it cannot open;
 *      no stylesheet rule moves the page's top on one stage (Edit's took it 16px higher);
 *   2. the cut's Sources open as a column of their own beside the monitor (as the inspector does), never inside it;
 *   3. in Editor mode a Board, Still or Motion chip (or 4–6) opens that lens, Edit (or 7) returns to the whole film, a pick
 *      in the film's lanes opens the lens of its row, Whole film | Lens still switches by hand, and the address says each;
 *      the Director moving to a stage closes the layer so the stage is on screen. Nothing here writes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
/* Motion mounts the shot's own motion room, which binds the installed packages. */
const packages = await readLtxShotWorkflowPackages();
const tick = () => new Promise((resolve) => setImmediate(resolve));
const STAGES = ["Brief", "Look", "References", "Board", "Still", "Motion", "Edit"];
const ZERO = "2026-11-22T10:00:00.000Z";
const take = (id) => ({ id: `src-${id}`, label: `Take ${id}`, kind: "video", shotId: id, hasAudio: false, ref: ref(`${id}.mp4`, "video"), clipRunId: `run-${id}`, sha256: "a".repeat(64),
  byteLength: 100, frameCount: 48, fpsNumerator: 24, fpsDenominator: 1 });
const TRACKS = [{ id: "v1", kind: "video", label: "V1", order: 0, muted: false, solo: false, locked: false, gain: 1 }, { id: "a1", kind: "audio", label: "A1", order: 1, muted: false, solo: false, locked: false, gain: 1 }];
const SEQUENCE = { version: 1, id: "seq", name: "First cut", fps: 24, width: 1920, height: 1080, sources: [take("s1")], tracks: TRACKS,
  instances: [{ id: "i1", sourceId: "src-s1", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] };
const EDITOR = { version: 1, revision: 1, cursor: "h1", history: [{ id: "h1", parentId: null, label: "Start", createdAt: ZERO, sequence: SEQUENCE }], redoIds: [], versions: [], exports: [], requests: [] };
const shots = () => [
  { ...mkShot({ id: "s1", index: 1, label: "Arrival", durationSeconds: 5 }), keyframe: ref("s1.png"), keyframeRunId: "k1", clip: ref("s1.mp4", "video"), clipRunId: "run-s1", status: "completed", updatedAt: ZERO },
  { ...mkShot({ id: "s2", index: 2, label: "Listening", durationSeconds: 4 }), keyframe: ref("s2.png"), keyframeRunId: "k2", clip: null, status: "completed", updatedAt: ZERO },
];
/** The header's controls as an artist meets them: each one's name, whether it presses, and its look. */
const headerControls = (tree) => renderedNodes(renderedNodes(tree, (node) => node.type === "header" && node.props["data-workspace-hero"] !== undefined)[0], (node) => node.type === "button")
  .map((node) => ({ name: node.props["aria-label"] ?? flat(node), className: node.props.className }));

test("the project header and the stage reel are one layout on every stage, Edit's cut included, and Editor mode is always there, disabled with its reason where it cannot open", async (t) => {
  const project = { ...mkProject(shots(), { name: "Deep Core" }), castPolicy: "none", editor: EDITOR };
  const runtime = await componentRuntime({ clientModules: ["@/components/artist-workspace"], memoizeHooks: true });
  t.after(() => runtime.dispose());
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const draw = () => runtime.render(ProjectWorkspace, { initialProject: project, ltxWorkflowPackages: packages });
  const reel = (tree) => renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Production stages")[0];
  const seen = [];
  for (const label of STAGES) {
    await clickRendered(renderedButton(reel(draw()), label));
    const tree = draw();
    const hero = renderedNodes(tree, (node) => node.type === "header" && node.props["data-workspace-hero"] !== undefined)[0];
    const editorMode = renderedNodes(hero, (node) => node.type === "button" && node.props["aria-label"] === "Open Editor mode");
    assert.equal(editorMode.length, 1, `${label}: Editor mode is in the header`);
    seen.push({ label, tree, hero, reel: reel(tree), editorMode: editorMode[0], main: renderedNodes(tree, (node) => node.type === "main")[0] });
  }
  const edit = seen.at(-1);
  assert.equal(renderedNodes(edit.tree, (node) => node.props.component === "@/components/editor/edit-sequence-editor:EditSequenceEditor").length, 1, "Edit opens the cut's own editor");
  const brief = seen[0];
  for (const stage of seen) {
    assert.equal(stage.hero.props["data-workspace-hero"], brief.hero.props["data-workspace-hero"], `${stage.label}: the same hero, not a one-line form of it`);
    assert.equal(stage.hero.props.className, brief.hero.props.className, `${stage.label}: the hero is laid out as on Brief`);
    assert.deepEqual(headerControls(stage.tree), headerControls(brief.tree), `${stage.label}: the same header actions, in the same order, at the same size`);
    assert.equal(stage.main.props.className, brief.main.props.className, `${stage.label}: the header and the reel sit where they sit on Brief`);
    assert.equal(stage.reel.props.className, brief.reel.props.className, `${stage.label}: the same reel`);
    assert.deepEqual(renderedNodes(stage.reel, (node) => node.type === "button").map((node) => flat(node)), STAGES, `${stage.label}: the seven frames`);
    assert.equal(renderedNodes(stage.reel, (node) => node.props["data-step"] !== undefined).length, 7, `${stage.label}: each frame with its numbered node (the checkmark stepper), not a dot row`);
    const opens = ["Still", "Motion", "Edit"].includes(stage.label);
    assert.equal(!!stage.editorMode.props.disabled, !opens, `${stage.label}: Editor mode ${opens ? "opens" : "is disabled"} here`);
    if (opens) { assert.equal(stage.editorMode.props["aria-describedby"], undefined); assert.match(stage.editorMode.props.title, /The film full screen/); continue; }
    const why = renderedNodes(stage.tree, (node) => node.props.id === stage.editorMode.props["aria-describedby"])[0];
    assert.ok(why, `${stage.label}: the disabled button names its reason`);
    assert.match(flat(why), /Editor mode opens from Still, Motion and Edit/);
    assert.equal(stage.editorMode.props.title, flat(why), `${stage.label}: the same reason on hover`);
  }
  /* AND THE PAGE ABOVE THEM IS THE SAME (measured 2026-11-22 at 1920×1080: on Edit `main:has(.sequence-workspace)` took
     the page's top padding from 32px to 16px, so the title, the reel and Editor mode sat 16px higher on Edit and jumped
     when the artist switched to it). No stylesheet rule that applies to the page only while a stage's surface is on it
     (a `:has(…)` or `[data-stage…]` condition) may move its top: its padding, margin or offset. */
  const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const moving = rules.filter((rule) => /(^|[\s>+~(,])main\b/.test(rule.selector) && /:has\(|\[data-stage/.test(rule.selector)
    && /(^|[;\s])(padding|margin|top|inset)(-[a-z-]+)?\s*:/.test(rule.body));
  assert.ok(rules.some((rule) => /\.sequence-workspace\b/.test(rule.selector)), "the reader sees the cut's own rules");
  assert.deepEqual(moving.map((rule) => rule.selector), [], "no stage moves the page's top under the header");
});

test("the cut's Sources open as a column of their own beside the monitor, as the inspector does, and never inside it", async (t) => {
  const project = { ...mkProject(shots()), id: "cut-project", castPolicy: "none", editor: EDITOR };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method ?? "GET" });
    if (String(url).startsWith("/api/comfy/view")) return new Response(null, { status: 503 });
    assert.equal(String(url), "/api/projects/cut-project/edit-sequence");
    assert.equal(options.method ?? "GET", "GET", "opening Sources writes nothing");
    return Response.json({ editor: EDITOR, sequence: SEQUENCE, plan: planEditSequence(SEQUENCE), expected: "e".repeat(64), sources: [] });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-sequence-editor"] });
  t.after(() => runtime.dispose());
  const { EditSequenceEditor } = await runtime.load("@/components/editor/edit-sequence-editor");
  for (const layer of [false, true]) {
    const props = { project, onProjectUpdated() {}, ...(layer ? { layer: true, aside: { type: "p", props: { "data-take-stack": "", children: "takes" } } } : {}) };
    const draw = () => runtime.render(EditSequenceEditor, props);
    for (let i = 0; i < 5; i++) { draw(); await runtime.flushEffects(); }
    const columns = (tree) => {
      const upper = renderedNodes(tree, (node) => String(node.props.className ?? "").split(/\s+/).includes("sequence-upper"))[0];
      assert.ok(upper, "the monitor's row");
      return [upper.props.children].flat(Infinity).filter((child) => child && typeof child === "object");
    };
    const bin = (row) => row.find((child) => child.props.id === "sequence-source-bin");
    const monitor = (row) => row.find((child) => String(child.props.className ?? "").split(/\s+/).includes("zb-ed-monitor"));
    assert.equal(bin(columns(draw())).props.hidden, true, "closed until Sources is pressed");
    await clickRendered(renderedButton(draw(), "Sources"));
    const row = columns(draw());
    assert.ok(bin(row), `${layer ? "Editor mode" : "Edit"}: the bin is a column of the monitor's row`);
    assert.equal(bin(row).props.hidden, false, "and open");
    assert.ok(monitor(row), "the monitor is its own column");
    assert.equal(renderedNodes(monitor(row), (node) => node.props.id === "sequence-source-bin").length, 0, "nothing of the bin is drawn inside the monitor");
    assert.ok(renderedNodes(monitor(row), (node) => node.props.component === "@/components/editor/edit-sequence-preview:EditSequencePreview").length === 1, "Program and its transport are in the monitor");
    assert.ok(row.indexOf(bin(row)) < row.indexOf(monitor(row)), "Sources sit to the monitor's left, where they were opened from");
    if (layer) assert.ok(row.findIndex((child) => renderedNodes(child, (node) => node.props["data-take-stack"] !== undefined).length) < row.indexOf(bin(row)), "after the take stack");
    await clickRendered(renderedButton(draw(), "Sources"));
  }
  /* The bin's own rules give it a column's flex basis and never take it out of the row over the monitor. */
  const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");
  const rules = [...css.matchAll(/([^{}]*\.sequence-source-bin[^{}]*)\{([^}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  assert.ok(rules.length > 0);
  assert.ok(rules.every((rule) => !/position\s*:\s*(absolute|fixed)/.test(rule.body)), `no rule floats the bin over the monitor: ${rules.map((rule) => rule.selector).join(" | ")}`);
  assert.ok(rules.some((rule) => /\.sequence-upper\s*>\s*\.sequence-source-bin/.test(rule.selector) && /flex\s*:\s*0 1 \d+px/.test(rule.body)), "a column of the row, with its own width");
  assert.ok(requests.every((request) => request.method === "GET"));
});

/* Editor mode, mounted in the workspace with its real layer and film editor (the lens view, the take compare and the cut's
   editor stay leaves): the address is the window's, every read is answered here and any write fails the test. */
const LAYER_MODULES = ["@/components/editor/editor-mode-layer", "@/components/editor/film-editor", "@/components/editor/film-editor-outline", "@/components/editor/film-editor-monitor",
  "@/components/editor/film-editor-inspector", "@/components/editor/film-editor-export", "@/components/editor/film-editor-parts", "@/components/editor/film-editor-live",
  "@/components/editor/film-editor-timeline", "@/components/editor/film-editor-proposal", "@/components/editor/film-editor-words", "@/components/production/render-cost-chip",
  "@/components/director/film-plan-board", "@/components/editor/film-editor-takes", "@/components/production/take-stack", "@/components/editor/use-cut-post", "@/components/editor/film-lanes"];
async function editorMode(t, project, search) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: class { close() {} } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  t.mock.method(globalThis, "setInterval", () => 1);
  t.mock.method(globalThis, "clearInterval", () => {});
  const oldWindow = globalThis.window, listeners = [], location = { search };
  globalThis.window = { location, history: { state: null, replaceState(_state, _title, url) { location.search = url.includes("?") ? `?${url.split("?")[1]}` : ""; } },
    addEventListener(name, fn) { listeners.push([name, fn]); }, removeEventListener(name, fn) { const at = listeners.findIndex((row) => row[0] === name && row[1] === fn); if (at >= 0) listeners.splice(at, 1); } };
  let runtime = null;
  /* The mounted effects clean up against this window first, then the window goes back. */
  t.after(() => { runtime?.dispose(); if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const address = new URL(String(url), "http://studio.test"), method = init.method ?? "GET";
    if (method !== "GET") { writes.push(`${method} ${address.pathname}`); return Response.json({ error: "no writes here" }, { status: 400 }); }
    if (address.pathname === `/api/projects/${project.id}/director`) return Response.json({ messages: [], question: null, summary: "", project,
      state: { planningStages: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts: [] } });
    if (address.pathname.endsWith("/active-work")) return Response.json({ shots: [] });
    if (address.pathname.endsWith("/planning")) return Response.json({ projectId: project.id, stages: [] });
    if (address.pathname === "/api/queue") return Response.json({ items: [], comfyReachable: true });
    if (address.pathname === "/api/telemetry") return Response.json({ renders: [] });
    if (/\/shots\/[^/]+\/takes$/.test(address.pathname)) return Response.json({ runs: [] });
    return Response.json({ error: `not in this test: ${address.pathname}` }, { status: 404 });
  });
  runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: LAYER_MODULES });
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const draw = () => runtime.render(ProjectWorkspace, { initialProject: project, ltxWorkflowPackages: packages });
  const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await tick(); } return draw(); };
  const press = async (key) => { for (const [name, fn] of [...listeners]) if (name === "keydown") fn({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: { tagName: "BODY", closest: () => null }, preventDefault() {} }); return settle(); };
  return { draw, settle, press, location, writes };
}
const filmEditor = (tree) => renderedNodes(tree, (node) => node.props["data-film-editor"] !== undefined)[0];
const chip = (tree, lens) => renderedNodes(tree, (node) => node.type === "button" && node.props["data-film-lens"] === lens)[0];
const lensView = (tree) => renderedNodes(tree, (node) => node.props.component === "@/components/editor/editor-lens-panels:EditorLensPanels")[0];
const query = (location) => Object.fromEntries(new URLSearchParams(location.search));
/** What the address says of Editor mode (the stage and shot under it are the workspace's own). */
const layerAddress = (location) => { const { editor, lens, view } = query(location); return JSON.parse(JSON.stringify({ editor, lens, view })); };

test("in Editor mode a stage chip opens its lens and Edit returns to the whole film, a pick in the lanes opens its row's lens, the toggle still works by hand, and the address agrees", async (t) => {
  const project = { ...mkProject(shots()), castPolicy: "none" };
  const mode = await editorMode(t, project, "?stage=still&shot=s1&editor=1&lens=still");
  let tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "film", "opened on the whole film");
  assert.equal(chip(tree, "still").props["aria-current"], "step");

  for (const lens of ["board", "still", "motion"]) {
    await clickRendered(chip(tree, lens));
    tree = await mode.settle();
    assert.equal(filmEditor(tree).props["data-film-editor-view"], "lens", `the ${lens} chip shows its lens without a second press`);
    assert.equal(lensView(tree)?.props.lens, lens, `the ${lens} lens leads`);
    assert.equal(chip(tree, lens).props["aria-current"], "step");
    assert.deepEqual(layerAddress(mode.location), { editor: "1", lens, view: "lens" }, `the address says the ${lens} lens is on`);
  }
  await clickRendered(chip(tree, "edit"));
  tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "film", "Edit returns to the whole film");
  assert.equal(lensView(tree), undefined);
  assert.deepEqual(layerAddress(mode.location), { editor: "1", lens: "edit" });

  /* Whole film | Lens still switches by hand, at the lens chosen. */
  await clickRendered(renderedButton(tree, "Lens"));
  tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "lens");
  assert.equal(lensView(tree).props.lens, "edit");
  assert.equal(query(mode.location).view, "lens");
  await clickRendered(renderedButton(tree, "Whole film"));
  tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "film");
  assert.equal(query(mode.location).view, undefined);

  /* A row chosen in the whole film's Cut panel first, so the lanes' pick below has to win over it on the way back. */
  const outlineRow = (tree_, number) => renderedNodes(tree_, (node) => node.type === "button" && node.props["data-film-outline-shot"] === number)[0];
  await clickRendered(outlineRow(tree, 1));
  tree = await mode.settle();
  assert.equal(outlineRow(tree, 1).props["aria-current"], "true");

  /* A pick in the film's lanes (the timeline's Strip, its Tracks rows Board, Still, Clip and Cut) opens the lens of its row. */
  await clickRendered(renderedButton(tree, "Strip"));
  tree = await mode.settle();
  const cell = (stage, shotId) => renderedNodes(mode.draw(), (node) => node.type === "button" && node.props["data-lane-cell"] === stage && node.props["data-cell-shot"] === shotId)[0];
  assert.ok(cell("board", "s2") && cell("still", "s2") && cell("clip", "s2") && cell("cut", "s2"), "the four lanes, a cell for each built shot");
  await clickRendered(cell("still", "s2"));
  tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "lens", "the Still row's cell opens the Still lens");
  assert.equal(lensView(tree).props.lens, "still");
  assert.equal(lensView(tree).props.shot?.id, "s2", "for the shot picked");
  assert.deepEqual(layerAddress(mode.location), { editor: "1", lens: "still", view: "lens" });

  /* The keys are the chips: 4 opens Board's lens, 7 the whole film. */
  tree = await mode.press("7");
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "film");
  assert.equal(query(mode.location).lens, "edit");
  assert.equal(outlineRow(tree, 2).props["aria-current"], "true", "back on the whole film, the shot picked in the lanes is the one chosen, not the row chosen before it");

  /* Start the cut, pressed from the whole film's bar, turns Editor mode to the cut once it has started: the Edit lens itself. */
  renderedNodes(tree, (node) => node.props.component === "@/components/editor/start-cut-action:StartCutAction")[0].props.onStarted();
  tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "lens", "Start the cut turns to the cut");
  assert.equal(lensView(tree).props.lens, "edit");
  assert.deepEqual(layerAddress(mode.location), { editor: "1", lens: "edit", view: "lens" });

  tree = await mode.press("4");
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "lens");
  assert.equal(lensView(tree).props.lens, "board");
  assert.equal(query(mode.location).view, "lens");

  /* The Director moving to a stage from inside Editor mode closes the layer, so the stage it named is on screen. */
  const director = renderedNodes({ type: "slot", props: { children: lensView(tree).props.director } }, (node) => typeof node.props?.onNavigate === "function")[0];
  assert.ok(director, "the Director is docked in the lens view");
  /* Its Review in the editor, from inside Editor mode, lands on the cut's own editor: the Edit lens itself. */
  director.props.onReviewInEditor(null);
  tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "lens");
  assert.equal(lensView(tree).props.lens, "edit", "Review in the editor turns the layer to the cut");
  director.props.onNavigate("board");
  tree = await mode.settle();
  assert.equal(filmEditor(tree), undefined, "the layer closed");
  assert.equal(renderedNodes(tree, (node) => node.props["data-stage"] === "board").length, 1, "on the stage the Director named");
  assert.deepEqual(layerAddress(mode.location), {}, "and the address no longer opens it");
  assert.equal(query(mode.location).stage, "board");
  assert.deepEqual(mode.writes, [], "choosing what Editor mode shows writes nothing");
});

test("Editor mode opens from the address as it was left: the lens and, when it was on, the lens view", async (t) => {
  const project = { ...mkProject(shots()), castPolicy: "none" };
  const mode = await editorMode(t, project, "?stage=motion&shot=s2&editor=1&lens=motion&view=lens");
  const tree = await mode.settle();
  assert.equal(filmEditor(tree).props["data-film-editor-view"], "lens");
  assert.equal(lensView(tree).props.lens, "motion");
  assert.equal(chip(tree, "motion").props["aria-current"], "step");
});
