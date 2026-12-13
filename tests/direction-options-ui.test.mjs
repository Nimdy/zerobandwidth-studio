/**
 * DIRECTION A / B / C ON THE LOOK STAGE (#167), mounted with the actual
 * planning actions and api-client. The Bible, directions, board and project
 * routes run as the actual routes against the sandboxed store; only the local
 * brain's HTTP and the concept lane's GPU admission are answered here.
 */
import { register } from "node:module";
import { randomUUID } from "node:crypto";
/* Mounted as the DGX Spark, where the frames can be drawn with klein or Z-Image. */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const conceptContract = await import("@/lib/projects/storyboard-concept-contract");
const bibleRoute = await import("../app/api/projects/[projectId]/bible/route.ts");
const projectRoute = await import("../app/api/projects/[projectId]/route.ts");
const boardRoute = await import("../app/api/projects/[projectId]/storyboard-board/route.ts");
const directionsRoute = await import("../app/api/projects/[projectId]/storyboard-board/directions/route.ts");
const framesRoute = await import("../app/api/projects/[projectId]/storyboard-board/directions/frames/route.ts");
const chooseRoute = await import("../app/api/projects/[projectId]/storyboard-board/directions/choose/route.ts");
const redrawRoute = await import("../app/api/projects/[projectId]/storyboard-board/directions/frames/redraw/route.ts");

const flat = (tree) => renderedText(tree).replace(/\s+/g, " ");
const MANIFEST = "# The piece\n\nZero is a wisp of cyan light. The Source is never personified.\n\n# Scene one\n\nZero drifts alone in the void.\n";
const STRUCTURES = { directions: ["Episodic discovery arc", "Parallel convergence", "Pure visual montage"].map((name, i) => ({ title: `Title ${"ABC"[i]}`, logline: `Logline ${"ABC"[i]}.`, structure: { name, meaning: "How it unfolds." } })), thinking: "" };
const OPTION = {
  cast: [{ name: "Zero", form: null }],
  world: { world: "A black void of particles.", staging: "One small figure.", light: "The core is the light.", filmLook: "Additive particle light.", tags: "void, signal" },
  palette: [{ hex: "#00f0ff", role: "Zero's core" }, { hex: "#8a2be2", role: "the current's trails" }],
  arc: [{ movement: "Stillness", emotion: "a held breath", seconds: 0, intensity: 2, colour: "#00f0ff" }, { movement: "Euphoria", emotion: "a rush of light", seconds: 40, intensity: 9, colour: "#8a2be2" }, { movement: "Release", emotion: "a long exhale", seconds: 55, intensity: 4 }],
  frames: [1, 2, 3, 4].map((i) => ({ title: `Frame ${i}`, picture: `Zero in the void, moment ${i}.` })),
  thinking: "",
};

const bodies = [];
function serve(context, projectId, seen) {
  const params = { params: Promise.resolve({ projectId }) };
  const request = (url, init) => new Request(`http://sandbox${url}`, { method: init.method ?? "GET", headers: { "content-type": "application/json" }, body: init.body });
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = String(url);
    seen.push(`${init.method ?? "GET"} ${path.replace(`/api/projects/${projectId}`, "")}`);
    if (path === `/api/projects/${projectId}/bible`) return (init.method === "POST" ? bibleRoute.POST : bibleRoute.GET)(request(path, init), params);
    if (path === `/api/projects/${projectId}`) return projectRoute.GET(request(path, init), params);
    if (path === `/api/projects/${projectId}/storyboard-board`) return boardRoute.GET(request(path, init), params);
    if (path === `/api/projects/${projectId}/storyboard-board/directions`) return (init.method === "POST" ? directionsRoute.POST : directionsRoute.GET)(request(path, init), params);
    if (path === `/api/projects/${projectId}/storyboard-board/directions/frames`) return framesRoute.POST(request(path, init), params);
    if (path === `/api/projects/${projectId}/storyboard-board/directions/choose`) return chooseRoute.POST(request(path, init), params);
    if (path === `/api/projects/${projectId}/storyboard-board/directions/frames/redraw`) { bodies.push(JSON.parse(init.body)); return redrawRoute.POST(request(path, init), params); }
    const preview = path.match(/\/storyboard-board\/concepts\/([^/]+)\/preview$/);
    if (preview) {
      /* The concept lane's own admission is proven elsewhere; here each frame is claimed and adopted through the store at once. */
      const concept = (await store.getProject(projectId)).storyboardBoard.concepts.find((c) => c.id === preview[1]);
      if (init.method === "POST") {
        const runId = randomUUID();
        const sha = conceptContract.storyboardConceptSourceSha256(conceptContract.storyboardConceptSourceSnapshot(projectId, concept));
        assert.equal((await store.claimStoryboardConceptRender(projectId, concept.id, runId, sha)).outcome, "claimed");
        assert.equal((await store.adoptStoryboardConceptRender(projectId, concept.id, runId, sha, { ref: { filename: `${concept.id}-${runId}.png`, subfolder: "x", type: "output" }, width: 1344, height: 768 })).outcome, "adopted");
        return Response.json({ phase: "queued", concept, runId, error: null });
      }
      return Response.json({ phase: "completed", concept, runId: concept.art?.runId ?? null, error: null });
    }
    const pathname = new URL(path).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions", `unexpected ${path}`);
    const messages = JSON.parse(init.body).messages;
    const answer = /READER of the writers' room/.test(messages[0].content) ? { summary: "Read.", characters: /wisp of cyan light/.test(messages[1].content) ? [{ name: "Zero", form: "wisp", quote: "Zero is a wisp of cyan light." }] : [] }
      : /DIRECTION [ABC] of three/.test(messages[0].content) ? OPTION : STRUCTURES;
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
  });
}

/* Bounded: a drawn frame is polled every three seconds, so four frames take about twelve. */
async function until(draw, pattern) {
  for (let tick = 0; tick < 400 && !pattern.test(flat(draw())); tick += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.match(flat(draw()), pattern);
}

test("the Look stage reads the manifest, writes A, B and C, draws one option's frames and chooses it, through the actual routes", async (context) => {
  const created = await store.createProject({ name: "Look stage directions", castPolicy: "single" });
  await store.updateProject(created.id, { treatment: MANIFEST, targetDurationSeconds: 60 });
  await store.createStoryboardBoard(created.id, "Board");
  const seen = [];
  serve(context, created.id, seen);
  const values = new Map();
  globalThis.window = { addEventListener() {}, removeEventListener() {}, sessionStorage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) } };
  context.after(() => { delete globalThis.window; });

  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/direction-options", "@/components/storyboard/direction-frame-detail", "@/components/storyboard/direction-status", "@/components/run-live-status", "@/components/director/use-planning-actions", "@/components/guided/use-guided-setup-recovery"] });
  context.after(() => runtime.dispose());
  const { DirectionOptions } = await runtime.load("@/components/storyboard/direction-options");
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  let project = await store.getProject(created.id);
  function Harness() {
    const planning = usePlanningActions({ project, onProjectUpdated: (next) => { project = next; } });
    return { type: DirectionOptions, props: { project, planning }, key: null };
  }
  const draw = () => runtime.render(Harness, {});
  draw();
  await runtime.flushEffects();

  assert.match(flat(draw()), /has read 0 of 2 sections of the manifest/);
  await clickRendered(renderedButton(draw(), "Read the manifest"));
  await until(draw, /Write the three directions/);
  assert.deepEqual(seen.filter((entry) => !entry.includes("127.0.0.1") && entry !== "GET /storyboard-board/directions").slice(0, 3), ["POST /bible", "POST /bible", "GET "], "every section read, then the project re-read");

  await clickRendered(renderedButton(draw(), "Write the three directions"));
  await until(draw, /Direction A[\s\S]*Direction B[\s\S]*Direction C/);
  const shown = flat(draw());
  assert.match(shown, /Title A Logline A\. Episodic discovery arc/);
  assert.match(shown, /1 · 0:00 Stillness · a held breath · 2 ?\/10/);
  assert.match(shown, /2 · 0:40 Euphoria · a rush of light · 9 ?\/10 · peak/, "the peak is the most intense movement");
  const panel = renderedNodes(draw(), (n) => n.props["aria-label"] === "Direction A emotion arc and palette")[0];
  assert.ok(panel, "each option has its arc and colour panel");
  const stops = renderedNodes(panel, (n) => n.type === "stop").map((n) => n.props.stopColor);
  assert.deepEqual(stops, ["#00f0ff", "#8a2be2", "#00f0ff"], "the arc is coloured by the palette colour each movement names, or the palette in turn");
  assert.equal(renderedNodes(panel, (n) => n.type === "text" && n.props["aria-label"] === "the peak").length, 1, "one starred peak");
  assert.match(flat(panel), /Zero's core #00f0ff[\s\S]*the current's trails #8a2be2/, "the palette with its roles");
  assert.equal(seen.filter((entry) => /preview|choose/.test(entry)).length, 0, "writing draws nothing and chooses nothing");

  const picker = renderedNodes(draw(), (n) => n.type === "select" && n.props["aria-label"] === "Key frame model")[0];
  assert.ok(picker, "on the Spark the artist chooses the model that draws the frames");
  assert.equal(picker.props.value, "flux2-klein-card", "klein base at high quality by default where it runs");
  const cardA = renderedNodes(draw(), (n) => n.props["aria-label"] === "Direction A")[0];
  await clickRendered(renderedButton(cardA, "Draw the four frames · GPU"));
  for (let tick = 0; tick < 400 && seen.filter((entry) => /^GET .*\/preview$/.test(entry)).length < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  await until(draw, /4 of 4 frames drawn\./);
  assert.equal(seen.filter((entry) => /^POST .*\/preview$/.test(entry)).length, 4, "one admission per frame");
  assert.deepEqual((await store.getProject(created.id)).storyboardBoard.concepts.map((c) => c.engine), ["flux2-klein-card", "flux2-klein-card", "flux2-klein-card", "flux2-klein-card"], "drawn with klein base at high quality");

  renderedNodes(draw(), (n) => n.type === "select" && n.props["aria-label"] === "Key frame model")[0].props.onChange({ target: { value: "z-image-turbo" } });
  await clickRendered(renderedButton(renderedNodes(draw(), (n) => n.props["aria-label"] === "Direction A")[0], "Draw again · GPU"));
  for (let tick = 0; tick < 400 && seen.filter((entry) => /^POST .*\/preview$/.test(entry)).length < 8; tick += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  await until(draw, /4 of 4 frames drawn\./);
  const redrawn = (await store.getProject(created.id)).storyboardBoard.concepts;
  assert.ok(redrawn.every((c) => !("engine" in c)), "drawn again with Z-Image, the model chosen");

  const cardImages = renderedNodes(renderedNodes(draw(), (n) => n.props["aria-label"] === "Direction A")[0], (n) => n.type === "img");
  assert.ok(cardImages.every((img) => /&w=640$/.test(img.props.src)), "the card shows thumbnails");

  /* A frame opens in the reference window, the shape of the Canvas character viewer. */
  await clickRendered(renderedNodes(draw(), (n) => n.type === "button" && n.props["aria-label"] === "Open A frame 2: Frame 2")[0]);
  const dialog = () => renderedNodes(draw(), (n) => n.props.role === "dialog")[0];
  assert.equal(dialog().props["aria-label"], "Direction A frame 2");
  const portal = renderedNodes(draw(), (n) => n.props.component === "@/components/ui/portal:Portal")[0];
  assert.ok(portal && renderedNodes(portal, (n) => n.props.role === "dialog").length === 1, "the window is rendered at the page body, never inside the blurred card it was opened from");
  const facts = flat(dialog());
  assert.match(facts, /Direction A · Title A Frame 2/);
  assert.match(facts, /Status drawn Model Z-Image Turbo Seed \d+ Last Run [0-9a-f]{8}/);
  assert.match(facts, /2 \/ 4 · ← →/);
  assert.doesNotMatch(renderedNodes(dialog(), (n) => n.type === "img")[0].props.src, /&w=/, "the window shows the full picture");
  assert.ok(renderedNodes(dialog(), (n) => n.type === "select" && n.props["aria-label"] === "Frame model")[0], "the model for the next draw is chosen in the window");

  await clickRendered(renderedNodes(dialog(), (n) => n.type === "button" && n.props["aria-label"] === "Next: Frame 3")[0]);
  assert.equal(dialog().props["aria-label"], "Direction A frame 3", "the arrows step through the option's frames");
  await clickRendered(renderedButton(dialog(), "↻ Regenerate · GPU"));
  await until(draw, /A's frame 3 is drawn again\./);
  assert.deepEqual(bodies.at(-1), { optionId: bodies.at(-1).optionId, frameIndex: 2, engine: "z-image-turbo" }, "one frame, the model chosen, the same words");

  assert.equal(renderedButton(dialog(), "✎ Draw with these words · GPU").props.disabled, true, "unchanged words draw nothing new");
  renderedNodes(dialog(), (n) => n.type === "textarea" && n.props["aria-label"] === "Frame picture")[0].props.onChange({ target: { value: "A lattice tower of violet light on black water." } });
  await clickRendered(renderedButton(dialog(), "✎ Draw with these words · GPU"));
  await until(draw, /A's frame 3 is drawn again with your words\./);
  assert.equal(bodies.at(-1).frameIndex, 2);
  assert.equal(bodies.at(-1).picture, "A lattice tower of violet light on black water.");
  const optionA = (await store.getProject(created.id)).storyboardBoard.directions.options.find((o) => o.letter === "A");
  assert.equal(optionA.frames[2].picture, "A lattice tower of violet light on black water.", "the option keeps the artist's words");
  await clickRendered(renderedButton(dialog(), "Close"));
  assert.equal(renderedNodes(draw(), (n) => n.props.role === "dialog").length, 0);

  const chooseA = renderedButton(renderedNodes(draw(), (n) => n.props["aria-label"] === "Direction A")[0], "Choose A");
  await clickRendered(chooseA);
  await until(draw, /Direction A, Title A, is the piece's direction\./);
  const board = (await store.getProject(created.id)).storyboardBoard;
  assert.equal(board.styleConfirmedCandidate, "Direction A · Title A");
  assert.equal(board.treatmentCard.logline, "Logline A.");
  assert.equal(board.styleContract.world, "A black void of particles.");
});

/*
 * STATUS ON EVERY BLOCK (owner, 2026-09-15: "we cannot leave the user
 * guessing"). A frame drawing, a frame waiting behind another Run, a frame
 * that failed and the writing pass each say where they are, on the tile, on
 * the option card, in the frame window and above the set, from the concept
 * lane's projection, ComfyUI's events for the Run's own prompt, and the
 * directions checkpoint.
 */
test("each direction block shows its Run's status: drawing with the sampler's step, waiting behind another Run, failed, and the writing pass call by call", async (context) => {
  const D = await import("@/lib/projects/directions");
  const progressStore = await import("@/lib/projects/directions-progress");
  const created = await store.createProject({ name: "Direction status", castPolicy: "single" });
  await store.createStoryboardBoard(created.id, "Board");
  const { structures } = D.parseDirectionStructures(STRUCTURES);
  const options = structures.map((structure) => D.parseDirectionOption(OPTION, { ...structure, id: randomUUID() }, { targetSeconds: 60, characters: [] }).option);
  await store.setStoryboardDirections(created.id, { options, note: "", bibleSha256: "b".repeat(64) });
  const optionA = options[0];
  await store.ensureStoryboardDirectionFrames(created.id, optionA.id, { engine: "flux2-klein", redraw: false, admitted: () => false });
  const frameIds = (await store.getProject(created.id)).storyboardBoard.directions.options[0].frames.map((frame) => frame.conceptId);
  const runIds = [randomUUID(), randomUUID(), randomUUID()];
  for (const [index, runId] of runIds.entries()) {
    const concept = (await store.getProject(created.id)).storyboardBoard.concepts.find((c) => c.id === frameIds[index]);
    const sha = conceptContract.storyboardConceptSourceSha256(conceptContract.storyboardConceptSourceSnapshot(created.id, concept));
    assert.equal((await store.claimStoryboardConceptRender(created.id, concept.id, runId, sha)).outcome, "claimed");
  }
  await store.failStoryboardConceptRender(created.id, frameIds[2], runIds[2], "ComfyUI refused the graph: out of memory");

  const startedAt = new Date(Date.now() - 12_000).toISOString();
  const projections = {
    [frameIds[0]]: { phase: "rendering", runId: runIds[0], error: null, run: { id: runIds[0], promptId: "prompt-drawing", status: "running", createdAt: startedAt, startedAt, finishedAt: null }, waiting: null },
    [frameIds[1]]: { phase: "queued", runId: runIds[1], error: null, run: { id: runIds[1], promptId: null, status: "queued", createdAt: startedAt, startedAt: null, finishedAt: null }, waiting: { ahead: 1, rendering: true } },
  };
  const params = { params: Promise.resolve({ projectId: created.id }) };
  context.mock.method(globalThis, "fetch", async (url) => {
    const path = String(url);
    if (path === `/api/projects/${created.id}/storyboard-board/directions`) return directionsRoute.GET(new Request(`http://sandbox${path}`), params);
    if (path === `/api/projects/${created.id}/storyboard-board`) return boardRoute.GET(new Request(`http://sandbox${path}`), params);
    if (path === "/api/gpu") return Response.json({ available: true, utilGpu: 97, tempC: 61, memUsedMB: 30_000, memTotalMB: 119_000 });
    const preview = path.match(/\/storyboard-board\/concepts\/([^/]+)\/preview$/);
    if (preview) {
      const concept = (await store.getProject(created.id)).storyboardBoard.concepts.find((c) => c.id === preview[1]);
      return Response.json(projections[preview[1]] ? { ...projections[preview[1]], concept } : { phase: concept.renderError ? "failed" : "idle", concept, runId: null, error: concept.renderError, run: null, waiting: null });
    }
    throw new Error(`unexpected ${path}`);
  });
  const feeds = [];
  globalThis.EventSource = class { constructor(url) { this.url = url; feeds.push(this); } close() { this.closed = true; } };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setInterval, clearInterval, setTimeout, clearTimeout, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };

  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/direction-options", "@/components/storyboard/direction-frame-detail", "@/components/storyboard/direction-status", "@/components/run-live-status", "@/components/director/use-planning-actions", "@/components/guided/use-guided-setup-recovery"] });
  /* Unmount first: the clocks and polls clear their timers through window. */
  context.after(() => { runtime.dispose(); delete globalThis.window; delete globalThis.EventSource; });
  const { DirectionOptions } = await runtime.load("@/components/storyboard/direction-options");
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  let project = await store.getProject(created.id);
  function Harness() {
    const planning = usePlanningActions({ project, onProjectUpdated: (next) => { project = next; } });
    return { type: DirectionOptions, props: { project, planning }, key: null };
  }
  const draw = () => runtime.render(Harness, {});
  const settle = async () => { draw(); await runtime.flushEffects(); for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setTimeout(resolve, 20)); draw(); await runtime.flushEffects(); };
  await settle();
  await settle();

  const cardA = () => renderedNodes(draw(), (n) => n.props["aria-label"] === "Direction A")[0];
  /* ONE ROW PER SECTION, THE SAME ROWS IN EVERY CARD (2026-09-27): the directions' grid lines the frames, the arc and the
     actions up across A, B and C (subgrid) only while each card's children are exactly these rows, empty or not. */
  const { DIRECTION_CARD_ROWS } = await runtime.load("@/components/storyboard/direction-options");
  const directionsGrid = renderedNodes(draw(), (n) => n.props.style?.["--rows"] !== undefined)[0];
  assert.equal(directionsGrid.props.style["--rows"], DIRECTION_CARD_ROWS.length, "each card spans one grid row per section");
  for (const letter of ["A", "B", "C"]) {
    const card = renderedNodes(draw(), (n) => n.props["aria-label"] === `Direction ${letter}`)[0];
    const rowsOf = [card.props.children].flat(Infinity).filter((child) => child && typeof child === "object");
    assert.deepEqual(rowsOf.map((child) => child.props["data-row"]), [...DIRECTION_CARD_ROWS], `Direction ${letter}: every section a row, in order`);
  }
  const tile = (index) => renderedNodes(cardA(), (n) => n.type === "button" && n.props["aria-label"] === `Open A frame ${index}: Frame ${index}`)[0];
  assert.match(flat(tile(1)), /Drawing · loading the model · 0:1\d/, "before the sampler reports, the drawing frame says the model is loading, with its clock from the Run's start");
  assert.match(flat(tile(2)), /Waiting for the GPU · 1 ahead · 0:1\d/, "a queued frame says how many Runs are ahead");
  assert.match(flat(tile(3)), /Failed/);
  assert.equal(renderedNodes(tile(3), (n) => n.props.role === "status")[0].props.title, "ComfyUI refused the graph: out of memory", "the failure's reason is on the tile");
  assert.equal(renderedNodes(tile(4), (n) => n.props.role === "status").length, 0, "a frame never drawn has no status");

  const feed = feeds.find((entry) => !entry.closed);
  assert.ok(feed, "the drawing frame's Run is followed live");
  feed.onopen?.();
  feed.onmessage({ data: JSON.stringify({ type: "progress", data: { prompt_id: "another-prompt", value: 7, max: 8 } }) });
  assert.match(flat(tile(1)), /Drawing · loading the model/, "another prompt's steps are not this frame's");
  feed.onmessage({ data: JSON.stringify({ type: "executing", data: { prompt_id: "prompt-drawing", node: "9" } }) });
  feed.onmessage({ data: JSON.stringify({ type: "progress", data: { prompt_id: "prompt-drawing", value: 4, max: 8 } }) });
  assert.match(flat(tile(1)), /Drawing 50% · 0:1\d/);

  const progress = renderedNodes(cardA(), (n) => n.props["aria-label"] === "Direction A drawing status")[0];
  assert.ok(progress, "the option card has a status window while its frames are drawn");
  const rows = flat(progress);
  assert.match(rows, /Drawing key frames · 0 of 4 drawn/);
  assert.match(rows, /1 · Frame 1 · drawing 50% · 0:1\d/);
  assert.match(rows, /2 · Frame 2 · waiting for the GPU · 1 ahead/);
  assert.match(rows, /3 · Frame 3 · ComfyUI refused the graph: out of memory/);
  assert.match(rows, /4 · Frame 4 · not drawn/);
  assert.equal(renderedButton(cardA(), "Draw the four frames · GPU").props.disabled, true, "no second draw starts while this option's frames are in flight");

  await clickRendered(tile(1));
  await settle();
  const dialog = renderedNodes(draw(), (n) => n.props.role === "dialog")[0];
  const window1 = flat(renderedNodes(dialog, (n) => n.props["aria-label"] === "Frame 1 status")[0]);
  assert.match(window1, /Frame 1 · Drawing 50%/);
  assert.match(window1, /sampler step 4\/8/);
  assert.match(window1, /Run [0-9a-f]{8}/);
  assert.match(window1, /Live feed connected/);
  assert.match(window1, /Node 9/);
  assert.match(window1, /GPU 97% · 61°C/);
  assert.match(flat(dialog), /Status drawing 50%/, "the window's facts say the frame is drawing, not drawn");

  /* The writing pass, started elsewhere, shows call by call from the server's checkpoint. */
  const tracker = progressStore.beginDirectionsProgress(created.id);
  tracker.step("structures", 1);
  tracker.finishStep("structures");
  tracker.step("A", 1);
  tracker.pieces("A", 120);
  const writing = await runtime.load("@/components/storyboard/direction-status");
  function Writing() { return { type: writing.DirectionsWritingProgress, props: { projectId: created.id, asked: false }, key: null }; }
  runtime.render(Writing, {});
  await runtime.flushEffects();
  for (let tick = 0; tick < 20; tick += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  const pass = flat(runtime.render(Writing, {}));
  assert.match(pass, /Writing Direction A, B and C on the local brain/);
  assert.match(pass, /Three structures that differ · written · 0:00/);
  assert.match(pass, /Direction A, whole · about 120 tokens written · 0:00/);
  assert.match(pass, /Direction B, whole · waiting/);
  tracker.finish({ status: "done" });
});

test("a frame's status counts a Run's projection only while the frame is in flight, and a poll from before a redraw never reads as drawn", async (context) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/direction-status", "@/components/run-live-status"] });
  context.after(() => runtime.dispose());
  const { directionFrameRunView } = await runtime.load("@/components/storyboard/direction-status");
  const concept = { id: "c1", art: null, artRunId: null, renderError: null, updatedAt: "2026-09-15T10:00:10.000Z" };
  const drawnBefore = { phase: "completed", runId: "old", error: null, concept: { ...concept, art: { runId: "old" }, updatedAt: "2026-09-15T10:00:00.000Z" } };
  assert.equal(directionFrameRunView(concept, [], {}), null, "nothing in flight, nothing failed: no status");
  assert.deepEqual(directionFrameRunView(concept, ["c1"], {}), { phase: "next", runId: null, since: null }, "on this page's list, not admitted yet");
  assert.deepEqual(directionFrameRunView(concept, ["c1"], { c1: drawnBefore }), { phase: "next", runId: null, since: null }, "the picture from before the redraw cleared it is not this draw");
  assert.equal(directionFrameRunView(concept, ["c1"], { c1: { ...drawnBefore, concept: { ...drawnBefore.concept, updatedAt: "2026-09-15T10:00:20.000Z" } } }), null, "drawn since the board was read: done");
  const rendering = { phase: "rendering", runId: "r", error: null, concept, run: { id: "r", promptId: "p", status: "running", createdAt: "2026-09-15T10:00:11.000Z", startedAt: "2026-09-15T10:00:12.000Z", finishedAt: null }, waiting: null };
  assert.equal(directionFrameRunView(concept, [], { c1: rendering }), null, "a finished Run's last poll never shows as drawing");
  assert.deepEqual(directionFrameRunView({ ...concept, artRunId: "r" }, [], { c1: rendering }), { phase: "rendering", runId: "r", since: "2026-09-15T10:00:12.000Z", waiting: null }, "a reloaded page follows a Run the ledger holds");
  assert.deepEqual(directionFrameRunView({ ...concept, renderError: "out of memory" }, [], {}), { phase: "failed", runId: null, since: null, error: "out of memory" });
});
