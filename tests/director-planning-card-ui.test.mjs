import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, PLANNER_URL, installPlannerStub, lookAnswer, pitchA, pitchB, pitchC, propsAnswer } from "./director-planner-stub.mjs";

/**
 * THE PLANNING CARD, MOUNTED (the slice's part 3).
 *
 * The card and the actual api-client run in the component runtime; every
 * request it makes is answered by the ACTUAL route handler against the
 * sandboxed store -- the planning table, a stage's versions, run, accept,
 * the artist's edit, lock, the Director's still binding, the project and the
 * board, a pitch's proofs -- and the planning runner runs each pass in
 * process. Only four things are answered here: the planner brain (the canned
 * answers of `director-planner-stub.mjs`), the GPU-busy read (so a test can
 * hold the GPU busy), the per-panel sketch render and the concept lane's
 * preview, whose GPU admissions are replaced by settling the panel's or the
 * concept's art through the store's own claim and adoption. Each of those
 * four answers a route that exists (asserted below).
 */

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "planning-card-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);
const plannerFetch = globalThis.fetch;

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const registry = await import("@/lib/projects/planning/registry");
const { storyboardPanelCurrentSourceSha256 } = await import("@/lib/projects/storyboard-panel-workflow-package-server");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const tableRoute = await import("../app/api/projects/[projectId]/planning/route.ts");
const stageRoute = await import("../app/api/projects/[projectId]/planning/[stage]/route.ts");
const runRoute = await import("../app/api/projects/[projectId]/planning/[stage]/run/route.ts");
const acceptRoute = await import("../app/api/projects/[projectId]/planning/[stage]/accept/route.ts");
const lockRoute = await import("../app/api/projects/[projectId]/planning/[stage]/lock/route.ts");
const bindRoute = await import("../app/api/projects/[projectId]/director/stills/bind/route.ts");
const projectRoute = await import("../app/api/projects/[projectId]/route.ts");
const boardRoute = await import("../app/api/projects/[projectId]/storyboard-board/route.ts");
const characterRoute = await import("../app/api/characters/[id]/route.ts");
const proofsRoute = await import("../app/api/projects/[projectId]/planning/[stage]/proofs/route.ts");
const conceptContract = await import("@/lib/projects/storyboard-concept-contract");
const look = await import("@/lib/projects/planning/look-types");
const { worldConceptBlocks } = await import("@/lib/projects/world-concepts");
const { viewUrl } = await import("@/lib/api-client");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;
const LIBRARY = await characters.listCharacters();
const PLACE_IDS = ["the-pylon-orchard", "the-cable-river", "the-relay-tower"];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/* The answered routes exist: the card is never answered for a door the app does not have. */
for (const file of ["app/api/gpu/busy/route.ts", "app/api/projects/[projectId]/storyboard-board/panels/[panelId]/render/route.ts", "app/api/projects/[projectId]/storyboard-board/concepts/[conceptId]/preview/route.ts"]) {
  assert.ok(existsSync(path.join(process.cwd(), file)), `${file} is a route the app has`);
}

async function projectWithSong() {
  const project = await store.createProject({ name: `Card ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  return store.getProject(project.id);
}

async function settle(projectId, stage, key = "") {
  const queued = await routes.queuePlanningRun(projectId, stage, { key });
  for (let tick = 0; tick < 1500; tick += 1) {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    if (row && !["queued", "running"].includes(row.status)) {
      assert.equal(row.status, "done", row.error ?? "");
      return artifacts.getPlanningArtifact(row.artifactId);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out on ${stage}`);
}

/** Everything before the section plan, accepted through the route server (the card drives the rest). */
async function designedProject() {
  const project = await projectWithSong();
  const accept = (stage, artifactId, extra = {}) => routes.acceptPlanningStageArtifact(project.id, stage, { artifactId, ...extra });
  await accept("song-notes", (await settle(project.id, "song-notes")).id);
  await accept("look", (await settle(project.id, "look")).id, { choice: "C" });
  assert.equal((await accept("design-style", (await settle(project.id, "design-style")).id)).body.projection.status, "done");
  await accept("design-presence", (await settle(project.id, "design-presence")).id);
  for (const id of PLACE_IDS) await accept("design-place", (await settle(project.id, "design-place", id)).id);
  planner.queue("design-props", propsAnswer(PLACE_IDS));
  await accept("design-props", (await settle(project.id, "design-props")).id);
  return store.getProject(project.id);
}

/**
 * The card's HTTP: each request goes to the actual route handler, except the
 * GPU-busy read and the panel sketch render (see the file's header).
 */
function serve(context, projectId, state) {
  const params = (extra = {}) => ({ params: Promise.resolve({ projectId, ...extra }) });
  const request = (url, init) => new Request(`http://sandbox${url}`, { method: init.method ?? "GET", headers: { "content-type": "application/json" }, body: init.body });
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const raw = String(url);
    if (raw.startsWith(PLANNER_URL)) return plannerFetch(url, init);
    const method = init.method ?? "GET";
    const { pathname } = new URL(raw, "http://sandbox");
    state.seen.push({ method, path: pathname.replace(`/api/projects/${projectId}`, ""), body: init.body ? JSON.parse(init.body) : null });
    const base = `/api/projects/${projectId}`;
    if (pathname === "/api/gpu/busy") return Response.json({ busy: state.gpuBusy });
    const character = pathname.match(/^\/api\/characters\/([^/]+)$/);
    if (character && method === "PATCH") return characterRoute.PATCH(request(raw, init), { params: Promise.resolve({ id: decodeURIComponent(character[1]) }) });
    if (pathname === base && method === "GET") return projectRoute.GET(request(raw, init), params());
    if (pathname === `${base}/storyboard-board` && method === "GET") return boardRoute.GET(request(raw, init), params());
    if (pathname === `${base}/planning` && method === "GET") return tableRoute.GET(request(raw, init), params());
    if (pathname === `${base}/director/stills/bind` && method === "POST") return bindRoute.POST(request(raw, init), params());
    const planning = pathname.match(new RegExp(`^${base}/planning/([^/]+)(/run|/accept|/lock|/proofs)?$`));
    if (planning) {
      const [, stage, action] = planning;
      const ctx = params({ stage: decodeURIComponent(stage) });
      if (!action && method === "GET") return stageRoute.GET(request(raw, init), ctx);
      if (!action && method === "PUT") return stageRoute.PUT(request(raw, init), ctx);
      if (action === "/run") return runRoute.POST(request(raw, init), ctx);
      if (action === "/accept") return acceptRoute.POST(request(raw, init), ctx);
      if (action === "/lock") return lockRoute.POST(request(raw, init), ctx);
      if (action === "/proofs") return (method === "POST" ? proofsRoute.POST : proofsRoute.GET)(request(raw, init), ctx);
    }
    const preview = pathname.match(new RegExp(`^${base}/storyboard-board/concepts/([^/]+)/preview$`));
    if (preview) {
      const conceptId = decodeURIComponent(preview[1]);
      const concept = (await store.getProject(projectId)).storyboardBoard.concepts.find((entry) => entry.id === conceptId);
      if (method === "POST") {
        /* The GPU admission is not run: the concept's picture settles through the store's own claim and adoption. */
        const sha = conceptContract.storyboardConceptSourceSha256(conceptContract.storyboardConceptSourceSnapshot(projectId, concept));
        const runId = randomUUID();
        assert.equal((await store.claimStoryboardConceptRender(projectId, conceptId, runId, sha)).outcome, "claimed");
        const ref = await saveOutputFile("storyboard", `concept-${runId}.png`, new Uint8Array(PNG));
        assert.equal((await store.adoptStoryboardConceptRender(projectId, conceptId, runId, sha, { ref, width: 1344, height: 768 })).outcome, "adopted");
        return Response.json({ phase: "queued", concept, runId, error: null }, { status: 202 });
      }
      return Response.json({ phase: "completed", concept, runId: concept.art?.runId ?? null, error: null });
    }
    const render = pathname.match(new RegExp(`^${base}/storyboard-board/panels/([^/]+)/render$`));
    if (render) {
      const panelId = decodeURIComponent(render[1]);
      if (method === "POST") {
        /* The GPU admission is not run: the panel's art settles through the store's own claim and adoption. */
        const project = await store.getProject(projectId);
        const panel = project.storyboardBoard.panels.find((entry) => entry.id === panelId);
        const sha = await storyboardPanelCurrentSourceSha256(project, project.storyboardBoard, panel);
        const runId = randomUUID();
        assert.equal((await store.claimStoryboardPanelRender(projectId, panelId, runId, sha)).outcome, "claimed");
        const ref = await saveOutputFile("storyboard", `panel-${runId}.png`, new Uint8Array(PNG));
        assert.equal((await store.adoptStoryboardPanelRender(projectId, panelId, runId, sha, { ref, width: 1024, height: 576 })).outcome, "adopted");
        return Response.json({ phase: "queued", runId, error: null, panel });
      }
      const panel = (await store.getProject(projectId)).storyboardBoard.panels.find((entry) => entry.id === panelId);
      return Response.json({ phase: "completed", error: null, runId: panel.art?.runId ?? null, panel });
    }
    throw new Error(`the card asked for a route this test does not answer: ${method} ${pathname}`);
  });
}

/* The words as read: the runtime puts a space around every JSX expression, so none is kept before punctuation or inside quotes. */
const flat = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/\s+([:;,.)”])/g, "$1").replace(/([(“])\s+/g, "$1");

/**
 * `withPlanning`: the card is handed the planning actions, as the workspace
 * hands them, so the look board can draw a pitch's proofs.
 */
async function mount(context, project, focus, { gpuBusy = null, withPlanning = false, docked = false } = {}) {
  const state = { seen: [], gpuBusy, project, focus, stale: [], navigated: [], planningChanges: 0, docked };
  serve(context, project.id, state);
  const runtime = await componentRuntime({
    mountEffects: true,
    clientModules: ["@/components/director/planning-card", "@/components/director/pitch-look-board", "@/components/storyboard/direction-status", "@/components/run-live-status"],
  });
  context.after(() => runtime.dispose());
  const { PlanningCard } = await runtime.load("@/components/director/planning-card");
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  function Harness() {
    const planning = withPlanning ? usePlanningActions({ project: state.project, onProjectUpdated: (next) => { state.project = next; } }) : undefined;
    return {
      type: PlanningCard,
      props: {
        planning,
        project: state.project,
        characters: state.characters ?? LIBRARY,
        focus: state.focus,
        staleSketchPanelIds: state.stale,
        onProjectUpdated: (next) => { state.project = next; },
        onBoardChanged: (board) => { state.project = { ...state.project, storyboardBoard: board }; },
        onStaleIdsChanged: (ids) => { state.stale = ids; },
        onNavigate: (stage) => { state.navigated.push(stage); },
        onPlanningChanged: () => { state.planningChanges += 1; },
        docked: state.docked,
      },
      key: null,
    };
  }
  const draw = () => runtime.render(Harness, {});
  async function until(pattern, within = draw) {
    for (let tick = 0; tick < 600; tick += 1) {
      draw();
      await runtime.flushEffects();
      if (pattern.test(flat(within()))) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.match(flat(within()), pattern);
  }
  draw();
  await runtime.flushEffects();
  const stageCard = (name) => renderedNodes(draw(), (node) => node.props["aria-label"] === `${name} stage`)[0];
  const posts = (suffix) => state.seen.filter((entry) => entry.method !== "GET" && entry.path.endsWith(suffix));
  return { state, draw, until, stageCard, posts, runtime };
}

/** A pitch card's rows as rendered: its direct children, which the board's subgrid lays on one shared row each. */
const cardRows = (card) => [card.props.children].flat(Infinity).filter((child) => child && typeof child === "object");
/** The elements that hold `found` inside `tree`, nearest first. */
function holdersOf(tree, found) {
  const trail = [];
  const walk = (node, above) => {
    if (Array.isArray(node)) return node.some((child) => walk(child, above));
    if (!node || typeof node !== "object") return false;
    if (node === found) { trail.push(...above); return true; }
    return walk(node.props.children, [node, ...above]);
  };
  walk(tree, []);
  return trail;
}
const classOf = (node) => node.props.className ?? "";

test("the planning card runs, reads and accepts the Director's stages in order: song notes on Brief, three pitches side by side on Look, the style onto the board, an artist edit and a lock", async (context) => {
  const project = await projectWithSong();
  const card = await mount(context, project, "brief");
  const { state, draw, until, stageCard, posts } = card;

  await until(/Song notes ready to run/);
  const strip = renderedNodes(draw(), (node) => node.props["aria-label"] === "Director planning stages")[0];
  assert.deepEqual(
    renderedNodes(strip, (node) => node.type === "button").map((button) => renderedText(button.props.children[0])),
    ["Song notes", "Three pitches", "Style lock", "Who is in it", "Places", "Props", "Section plan", "Shots", "Revise panels"],
    "every stage, in the Director's order, on every copy of the card",
  );
  assert.equal(renderedNodes(draw(), (node) => node.props["aria-label"]?.endsWith(" stage")).length, 1, "Brief shows the stage that fills it");
  assert.equal(stageCard("Three pitches"), undefined, "the look is not expanded on Brief");
  await clickRendered(renderedNodes(strip, (node) => node.type === "button")[1]);
  assert.deepEqual(state.navigated, ["look"], "the strip opens the workspace stage a planning stage lives on");

  /* Run: the pass runs on the planner, and the card reads it back as moods and verbatim quotes. */
  await clickRendered(renderedButton(stageCard("Song notes"), "Run"));
  assert.deepEqual(posts("/planning/song-notes/run").map((entry) => entry.body), [{ key: "" }]);
  await until(/Song notes draft to review/, () => stageCard("Song notes"));
  await until(/Section 1: mood of part 0/, () => stageCard("Song notes"));
  assert.match(flat(stageCard("Song notes")), /“Love is not an empty sky” · lyrics/);
  assert.match(flat(stageCard("Song notes")), /1 attempt · \d+ s · thinking off/, "how the pass went is on the card");
  await clickRendered(renderedButton(stageCard("Song notes"), "Accept"));
  await until(/Version 1 accepted\./, () => stageCard("Song notes"));
  assert.equal(posts("/planning/song-notes/accept").length, 1);

  /* Look: three pitches side by side, each with its cast and its palette by name; the accept is the choice. */
  state.focus = "look";
  await until(/Three pitches ready to run/);
  await clickRendered(renderedButton(stageCard("Three pitches"), "Run"));
  await until(/Choose C/, () => stageCard("Three pitches"));
  const pitch = (letter) => renderedNodes(stageCard("Three pitches"), (node) => node.props["aria-label"] === `Pitch ${letter}`)[0];
  assert.ok(pitch("A") && pitch("B") && pitch("C"), "three pitches");
  assert.equal(renderedNodes(stageCard("Three pitches"), (node) => /lg:grid-cols-3/.test(node.props.className ?? "")).length, 1, "side by side");
  assert.match(flat(pitch("A")), /Cast · human Wren as a woman: she is the only watcher/);
  assert.match(flat(pitch("B")), /Needs a drawn version of Wren: the library holds her only as a photograph/, "a drawn look names what it needs, never a photograph");
  assert.match(flat(pitch("C")), /Wren Wisp as a small being of light/);
  assert.match(flat(pitch("A")), /Palette steel blue the cold brass the dome amber the bulbs ash grey the ice/, "each colour with its role in words");
  assert.match(flat(pitch("C")), /Palette cyan the current ultramarine the field red the lamps ink black the plain/);
  assert.match(flat(pitch("C")), /The pylon orchard \(built, night, vast\): Rows of lattice pylons/);
  /* What the music does to the picture: each set piece as its opening and its one change, in its section (the wow lab). */
  const setPieces = renderedNodes(pitch("C"), (node) => node.props["aria-label"] === "Pitch C set pieces")[0];
  assert.equal(renderedNodes(setPieces, (node) => node.type === "li").length, pitchC().setPieces.length, "one row per set piece");
  assert.ok(flat(setPieces).includes(pitchC().setPieces[0].change), "the change, in the pitch's own words");
  await clickRendered(renderedButton(pitch("C"), "Choose C"));
  await until(/Pitch C is the look\./, () => stageCard("Three pitches"));
  assert.deepEqual(posts("/planning/look/accept").map((entry) => entry.body.choice), ["C"]);
  await until(/Three pitches accepted/, () => stageCard("Three pitches"));
  await until(/chosen/, () => pitch("C"));
  assert.ok(renderedButton(pitch("A"), "Choose A instead"), "the artist can choose again without a new run");

  /* Lock: the accepted look is held; a pass cannot run over it and the server refuses another choice. */
  await clickRendered(renderedButton(stageCard("Three pitches"), "Lock"));
  await until(/Locked: no pass replaces it/, () => stageCard("Three pitches"));
  assert.deepEqual(posts("/planning/look/lock").map((entry) => entry.body), [{ key: "", locked: true }]);
  await until(/locked/, () => renderedNodes(stageCard("Three pitches"), (node) => node.type === "header")[0]);
  assert.equal(renderedButton(stageCard("Three pitches"), "Run again (a new take)").props.disabled, true, "a locked version cannot be run over");
  await clickRendered(renderedButton(pitch("A"), "Choose A instead"));
  await until(/is locked\. Unlock it before choosing another\./, () => stageCard("Three pitches"));
  /* The header's badge reads the planning table; the Lock/Unlock button reads the stage's versions, a second read the
     lock started that can land after the refusal above. Wait for that read, not for the clock. */
  await until(/(^|\s)Unlock(\s|$)/, () => renderedNodes(stageCard("Three pitches"), (node) => node.type === "button"));
  await clickRendered(renderedButton(stageCard("Three pitches"), "Unlock"));
  await until(/Unlocked\./, () => stageCard("Three pitches"));

  /* The style lock, accepted, is written onto the board: the page is handed the project with its board. */
  await until(/Style lock ready to run/);
  await clickRendered(renderedButton(stageCard("Style lock"), "Run"));
  await until(/Style lock draft to review/, () => stageCard("Style lock"));
  const styleDraft = artifacts.listPlanningArtifactVersions(project.id, "design.style", "").find(row => row.status === "draft");
  assert.ok(styleDraft);
  /* "draft to review" is the planning table's word; the style itself is drawn from the stage's versions, read after it. */
  await until(/Panels with nobody in them: 50%–70% · set by brain/, () => stageCard("Style lock"));
  for (const group of styleDraft.content.paletteGroups) {
    const shown = renderedNodes(stageCard("Style lock"), node => node.type === "li").find(node =>
      renderedNodes(node, child => child.type === "span" && child.props.children === group.id).length > 0);
    assert.ok(shown, `Palette group ${group.id} is rendered together`);
    for (const name of group.names) assert.ok(flat(shown).includes(name));
    for (const value of [group.groupPhrase, group.finishSentence].filter(Boolean))
      assert.ok(renderedNodes(shown, node => node.type === "p" && node.props.children === value).length > 0, value);
  }
  assert.match(flat(stageCard("Style lock")), /Panels with nobody in them: 50%–70% · set by brain/);
  await clickRendered(renderedButton(stageCard("Style lock"), "Accept"));
  await until(/Version 1 accepted\. Written onto the board\./, () => stageCard("Style lock"));
  assert.ok(state.project.storyboardBoard?.styleContract, "the projection's board reached the page");

  /* The artist's edit: JSON checked by the stage on the server; brain wardrobe refused, the artist's accepted and locked. */
  state.focus = "references";
  await until(/Who is in it ready to run/);
  await clickRendered(renderedButton(stageCard("Who is in it"), "Run"));
  await until(/Who is in it draft to review/, () => stageCard("Who is in it"));
  await until(/Wren Wisp is drawn as a small being of light \(it\)\. No wardrobe/, () => stageCard("Who is in it"));
  assert.match(flat(stageCard("Who is in it")), /Wren Wisp is drawn as a small being of light \(it\)\. No wardrobe/);
  await clickRendered(renderedButton(stageCard("Who is in it"), "Accept"));
  await until(/Version 1 accepted\./, () => stageCard("Who is in it"));
  await until(/Version 1 · accepted/, () => stageCard("Who is in it"));
  await clickRendered(renderedButton(stageCard("Who is in it"), "Edit"));
  const editor = () => renderedNodes(stageCard("Who is in it"), (node) => node.type === "textarea")[0];
  const accepted = JSON.parse(editor().props.value);
  assert.equal(accepted.people[0].characterId, wisp.id, "the editor opens on the version shown");
  editor().props.onChange({ target: { value: "{ not json" } });
  await clickRendered(renderedButton(stageCard("Who is in it"), "Save my version"));
  await until(/That is not valid JSON; nothing was sent\./, () => stageCard("Who is in it"));
  assert.equal(posts("/planning/design-presence").filter((entry) => entry.method === "PUT").length, 0, "a malformed edit never leaves the page");
  const wardrobe = (origin) => ({ ...accepted, people: [{ ...accepted.people[0], wardrobe: { text: { upper: "It wears a thin ring of cyan light.", full: "", hand: "", back: "" }, origin } }] });
  editor().props.onChange({ target: { value: JSON.stringify(wardrobe("brain-proposal")) } });
  await clickRendered(renderedButton(stageCard("Who is in it"), "Save my version"));
  await until(/wardrobe/i, () => renderedNodes(stageCard("Who is in it"), (node) => node.props.role === "alert")[0] ?? []);
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "design.presence", "").length, 1, "the server's refusal wrote nothing");
  editor().props.onChange({ target: { value: JSON.stringify(wardrobe("artist")) } });
  await clickRendered(renderedButton(stageCard("Who is in it"), "Save my version"));
  await until(/Your version 2 is accepted and locked\./, () => stageCard("Who is in it"));
  const current = artifacts.currentAcceptedPlanningArtifact(project.id, "design.presence", "");
  assert.equal(current.origin, "artist-edit");
  assert.equal(current.locked, true);
  assert.equal(current.content.people[0].wardrobe.origin, "artist");
  await until(/Version 2 · accepted · your edit/, () => stageCard("Who is in it"));
  assert.match(flat(stageCard("Who is in it")), /Wardrobe \(artist\): upper: It wears a thin ring of cyan light\./);
  assert.ok(renderedButton(stageCard("Who is in it"), "Unlock"), "the artist's version is shown locked");

  /* A keyed stage: one place at a time, read as its paragraph. */
  await until(/Places .*The relay tower · ready to run/);
  await clickRendered(renderedButton(stageCard("Places"), "The relay tower · ready to run"));
  await clickRendered(renderedButton(stageCard("Places"), "Run"));
  assert.deepEqual(posts("/planning/design-place/run").map((entry) => entry.body), [{ key: "the-relay-tower" }]);
  await until(/The relay tower at night, a broad black plain crossed by a gravel track/, () => stageCard("Places"));
  assert.match(flat(stageCard("Places")), /Furniture: gravel track; steel fence; concrete hut · lights: red lamps/);
  assert.match(flat(stageCard("Places")), /Facet · the concrete hut/);

  /* Accepting a place writes nothing onto the board, and still tells the page that planning moved: the roster beside it reads places on that. */
  const boardAt = (await store.getStoryboardBoard(project.id)).updatedAt;
  const changes = state.planningChanges;
  await clickRendered(renderedButton(stageCard("Places"), "Accept"));
  await until(/Version 1 accepted\./, () => stageCard("Places"));
  assert.doesNotMatch(flat(stageCard("Places")), /Written onto the board/, "a designed place has no projection");
  assert.equal((await store.getStoryboardBoard(project.id)).updatedAt, boardAt, "the board did not move");
  /* Reported after the card has read its table again, which settles just after the notice shows. */
  for (let tick = 0; tick < 200 && state.planningChanges === changes; tick += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(state.planningChanges, changes + 1, "the settled accept was reported to the page, once");
});

/*
 * THE PLANNING DOCK (2026-09-27). On Brief, References and Board the card led each stage: the Creative
 * Brief started at y 1340 and the first storyboard panel at y 4230 on the Spark. Docked, it is one status
 * line (what waits on the artist, and a button that opens the card) above the stage's own work, and the
 * card stays mounted beneath it, so a pass it started or a sketch it runs carries on while it is closed.
 */
test("on Brief, References and Board the planning card is one status line: what waits on the artist, a Review button, and the whole card kept mounted beneath it", async (context) => {
  const fresh = await projectWithSong();
  const { draw, until, stageCard } = await mount(context, fresh, "brief", { docked: true });
  const dock = () => renderedNodes(draw(), (node) => node.props["aria-label"] === "Director planning")[0];
  const status = () => renderedNodes(dock(), (node) => node.props["aria-label"] === "Planning status")[0];
  const toggle = () => renderedNodes(dock(), (node) => node.type === "button" && node.props["aria-controls"] === "planning-dock-brief")[0];
  const body = () => renderedNodes(dock(), (node) => node.props.id === "planning-dock-brief")[0];
  await until(/Song notes ready to run/, status);
  assert.match(flat(toggle()), /Review \(1\)/, "one key waits on the artist: ready to run");
  assert.match(classOf(dock()), /border-accent/, "and the line says so");
  assert.equal(body().props.hidden, true, "closed by default: one line");
  assert.equal(toggle().props["aria-expanded"], false);
  assert.ok(renderedNodes(body(), (node) => node.props["aria-label"] === "Song notes stage")[0], "the stage is mounted beneath the line while it is closed");
  assert.ok(stageCard("Song notes"));
  await clickRendered(toggle());
  assert.equal(body().props.hidden, false, "the artist opens it");
  assert.equal(toggle().props["aria-expanded"], true);
  assert.match(flat(toggle()), /Close/);

  /* Nothing waiting: the line is quiet, and the button only opens it. */
  const settledProject = await projectWithSong();
  await routes.acceptPlanningStageArtifact(settledProject.id, "song-notes", { artifactId: (await settle(settledProject.id, "song-notes")).id });
  const quiet = await mount(context, settledProject, "brief", { docked: true });
  const quietDock = () => renderedNodes(quiet.draw(), (node) => node.props["aria-label"] === "Director planning")[0];
  await quiet.until(/Song notes accepted/, () => renderedNodes(quietDock(), (node) => node.props["aria-label"] === "Planning status")[0]);
  const quietToggle = renderedNodes(quietDock(), (node) => node.type === "button" && node.props["aria-controls"] === "planning-dock-brief")[0];
  assert.equal(flat(quietToggle).trim(), "Open");
  assert.doesNotMatch(classOf(quietDock()), /border-accent/);

  /* Look is not docked: its pitches are the stage. */
  const look = await mount(context, settledProject, "look");
  assert.equal(renderedNodes(look.draw(), (node) => node.props["aria-label"] === "Planning status").length, 0, "no status line on Look");
  assert.equal(renderedNodes(look.draw(), (node) => node.props.hidden === true).length, 0, "nothing on Look is hidden behind it");
});

test("on Board the card reads the section plan as bars and slots and a section's shots as composed panel text, confirms hand-written panels, sketches the board one panel at a time when the GPU is free, and binds stills through the bind route", async (context) => {
  const project = await designedProject();
  const card = await mount(context, project, "board");
  const { state, draw, until, stageCard, posts } = card;

  /* The section plan: code's bars and holds, the brain's places and intent. */
  await until(/Section plan ready to run/);
  await clickRendered(renderedButton(stageCard("Section plan"), "Run"));
  await until(/Slots \(bars\)/, () => stageCard("Section plan"));
  const table = renderedNodes(stageCard("Section plan"), (node) => node.type === "table")[0];
  assert.equal(renderedNodes(table, (node) => node.type === "tr").length, 5, "a header and one row per section");
  assert.match(flat(stageCard("Section plan")), /64\.25 s of song/, "the holds add up to the song");
  await clickRendered(renderedButton(stageCard("Section plan"), "Accept"));
  await until(/Version 1 accepted\./, () => stageCard("Section plan"));

  /* One section's shots: the composed panel words, never a cast name; accepted onto the board. */
  await until(/Shots .*Section 1 · ready to run/);
  await clickRendered(renderedButton(stageCard("Shots"), "Run"));
  assert.deepEqual(posts("/planning/shots/run").map((entry) => entry.body), [{ key: "0" }]);
  await until(/Scene 1 · \d+ shots/, () => stageCard("Shots"));
  const composed = renderedNodes(stageCard("Shots"), (node) => node.type === "li" && /^Slot \d/.test(flat(node).trim()));
  assert.ok(composed.length >= 2, "each slot's composed panel");
  for (const panel of composed) assert.doesNotMatch(flat(panel), /\bWren\b/, "no cast name in a composed panel");
  assert.match(flat(composed[0]), /holds \d+\.\d\d s/);
  await clickRendered(renderedButton(stageCard("Shots"), "Accept"));
  await until(/Written onto the board\./, () => stageCard("Shots"));
  const scene1 = state.project.storyboardBoard.panels.filter((panel) => panel.sceneNumber === 1);
  assert.equal(scene1.length, composed.length, "the section's panels reached the page's board");

  /* A panel a person wrote in scene 2: the section's accept waits for the artist to confirm replacing it. */
  const hand = await store.addStoryboardPanel(project.id, { sceneNumber: 2, beat: "Hand panel", sketchPrompt: "A gravel track at night under a line of red lamps.", holdSeconds: 2 });
  state.project = await store.getProject(project.id);
  await clickRendered(renderedButton(stageCard("Shots"), "Section 2 · ready to run"));
  await clickRendered(renderedButton(stageCard("Shots"), "Run"));
  await until(/Scene 2 holds 1 panel a person wrote or edited/, () => stageCard("Shots"));
  await until(/Scene 2 · \d+ shots/, () => stageCard("Shots"));
  assert.equal(renderedButton(stageCard("Shots"), "Accept").props.disabled, true, "not replaced unconfirmed");
  renderedNodes(stageCard("Shots"), (node) => node.type === "input" && node.props.type === "checkbox")[0].props.onChange({ target: { checked: true } });
  await clickRendered(renderedButton(stageCard("Shots"), "Accept"));
  await until(/Written onto the board\./, () => stageCard("Shots"));
  assert.ok(posts("/planning/shots/accept").at(-1).body.confirm.includes(hand.id), "the confirmation names the hand panel");
  assert.equal((await store.getProject(project.id)).storyboardBoard.panels.some((panel) => panel.id === hand.id), false);

  /* A person edits one planned panel's words: it is theirs now, and its still is bound only on their word. */
  const edited = scene1[0];
  await store.updateStoryboardPanel(project.id, edited.id, { sketchPrompt: `${edited.sketchPrompt} The artist's own line.` });
  state.project = await store.getProject(project.id);

  /* Sketch the board: held while the GPU is busy, then every panel that needs it, one at a time. */
  state.gpuBusy = "a keyframe render";
  draw();
  await until(/The GPU is busy: a keyframe render/, () => renderedNodes(draw(), (node) => node.props["aria-label"] === "From the board")[0]);
  const steps = () => renderedNodes(draw(), (node) => node.props["aria-label"] === "From the board")[0];
  assert.equal(renderedButton(steps(), "Sketch the board").props.disabled, true, "no sketch while other heavy work holds the GPU");
  state.gpuBusy = null;
  for (let tick = 0; tick < 400 && renderedButton(steps(), "Sketch the board").props.disabled; tick += 1) {
    await card.until(/./);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  /* A set piece's landing is never sketched: its still is an edit of its opening's still. */
  const { storyboardPanelIsDerivedLanding } = await import("@/lib/projects/storyboard-board-types");
  const landings = state.project.storyboardBoard.panels.filter((panel) => storyboardPanelIsDerivedLanding(panel));
  assert.ok(landings.length > 0, "the stub's sections carry set pieces, so the board holds landings");
  const toDraw = state.project.storyboardBoard.panels.filter((panel) => !panel.art && !storyboardPanelIsDerivedLanding(panel)).length;
  assert.ok(toDraw > 0);
  await clickRendered(renderedButton(steps(), "Sketch the board"));
  await until(new RegExp(`Drew ${toDraw} of ${toDraw}\\.`), steps);
  const renders = state.seen.filter((entry) => /\/panels\/[^/]+\/render$/.test(entry.path));
  const admitted = renders.filter((entry) => entry.method === "POST");
  assert.equal(admitted.length, toDraw, "one admission per panel");
  for (let i = 1; i < admitted.length; i += 1) {
    const previous = admitted[i - 1].path;
    const between = renders.slice(renders.indexOf(admitted[i - 1]) + 1, renders.indexOf(admitted[i]));
    assert.ok(between.some((entry) => entry.method === "GET" && entry.path === previous), "each panel settles before the next is admitted");
  }

  /* Bind stills: nothing to bind before the shots are built; then through the bind route, with a confirmation per hand-edited panel. */
  assert.equal(renderedButton(steps(), "Bind stills from the board").props.disabled, true);
  assert.match(flat(steps()), /build the shots from the board first/);
  for (const panel of (await store.getProject(project.id)).storyboardBoard.panels.filter((entry) => entry.sceneNumber === 1)) {
    await store.addShot(project.id, { label: panel.beat, prompt: panel.sketchPrompt, storyboardPanelId: panel.id, durationSeconds: panel.holdSeconds });
  }
  state.project = await store.getProject(project.id);
  await clickRendered(renderedButton(steps(), "Bind stills from the board"));
  await until(/\d+ bound · \d+ already bound · \d+ skipped · \d+ refused/, steps);
  assert.deepEqual(posts("/director/stills/bind").map((entry) => entry.body), [{}]);
  assert.match(flat(steps()), /skipped · A person edited this panel's words\. Confirm it to bind a still from them\./);
  const editedShot = state.project.shots.find((shot) => shot.storyboardPanelId === edited.id);
  /* The result lands before the card re-reads the project and releases the button: wait for it, as the sketch step does above. */
  for (let tick = 0; tick < 400 && renderedButton(steps(), "Bind over it").props.disabled; tick += 1) {
    await card.until(/./);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  await clickRendered(renderedButton(steps(), "Bind over it"));
  await until(/1 bound · 0 already bound · 0 skipped · 0 refused/, steps);
  assert.deepEqual(posts("/director/stills/bind").at(-1).body, { shotIds: [editedShot.id], confirmShotIds: [editedShot.id] }, "the confirmation names that one shot");
  const after = (await store.getProject(project.id)).shots.find((shot) => shot.id === editedShot.id);
  assert.ok(after.stillDirection, `the confirmed shot carries its still direction now: ${flat(steps())}`);
  assert.doesNotMatch(after.stillDirection.exactInstruction ?? JSON.stringify(after.stillDirection), /Wren|Use Image/, "by form, never a name, and no image line");
});

test("on Look the card records what a character is for casting through the character's own PATCH, refuses clothes on the page, and clears it; an accepted style is written onto the board again without moving it", async (context) => {
  const project = await projectWithSong();
  const moss = await characters.createCharacter({ name: "Moss", description: "" });
  const accept = (stage, artifactId, extra = {}) => routes.acceptPlanningStageArtifact(project.id, stage, { artifactId, ...extra });
  await accept("song-notes", (await settle(project.id, "song-notes")).id);
  await accept("look", (await settle(project.id, "look")).id, { choice: "C" });
  const style = await settle(project.id, "design-style");
  assert.equal((await accept("design-style", style.id)).body.projection.status, "done");
  const card = await mount(context, await store.getProject(project.id), "look");
  card.state.characters = [...LIBRARY, moss];
  const { draw, until, stageCard, posts } = card;
  await until(/What each character is, for casting/);
  const row = () => renderedNodes(draw(), (node) => node.type === "li" && renderedText(node).includes("Moss"))[0];
  const control = (label) => renderedNodes(row(), (node) => node.props["aria-label"] === label)[0];

  control("Moss is").props.onChange({ target: { value: "human" } });
  control("Moss's form").props.onChange({ target: { value: "a man in a denim jacket" } });
  control("Moss's pronoun").props.onChange({ target: { value: "he" } });
  await clickRendered(renderedButton(row(), "Record form"));
  await until(/describes clothing or appearance \(jacket, denim\)/, row);
  assert.equal(posts(`/api/characters/${moss.id}`).length, 0, "refused on the page: nothing was sent");

  control("Moss's form").props.onChange({ target: { value: "a man" } });
  await clickRendered(renderedButton(row(), "Record form"));
  await until(/Recorded\./, row);
  assert.deepEqual(posts(`/api/characters/${moss.id}`).at(-1).body, { castForm: { embodiment: "human", form: "a man", pronoun: "he" } });
  assert.deepEqual((await characters.getCharacter(moss.id)).castForm, { embodiment: "human", form: "a man", pronoun: "he" });

  await clickRendered(renderedButton(row(), "Clear"));
  await until(/Cleared: this character cannot be cast/, row);
  assert.equal((await characters.getCharacter(moss.id)).castForm ?? null, null);

  /* The style is on the board already: writing it again is the retry, and writes nothing when nothing differs. */
  await until(/Write onto the board again/, () => stageCard("Style lock"));
  const before = (await store.getStoryboardBoard(project.id)).updatedAt;
  await clickRendered(renderedButton(stageCard("Style lock"), "Write onto the board again"));
  await until(/The accepted version was written again\. Written onto the board\./, () => stageCard("Style lock"));
  assert.equal(posts("/planning/design-style/accept").at(-1).body.artifactId, style.id);
  assert.equal((await store.getStoryboardBoard(project.id)).updatedAt, before, "the board did not move");
});

test("on References, Who is in it offers to write the accepted Presence onto the board again, and pressing it puts the cast on the roster (the backfill for a piece accepted before)", async (context) => {
  const project = await projectWithSong();
  const accept = (stage, artifactId, extra = {}) => routes.acceptPlanningStageArtifact(project.id, stage, { artifactId, ...extra });
  await accept("song-notes", (await settle(project.id, "song-notes")).id);
  await accept("look", (await settle(project.id, "look")).id, { choice: "C" });
  assert.equal((await accept("design-style", (await settle(project.id, "design-style")).id)).body.projection.status, "done");
  const presence = await settle(project.id, "design-presence");
  /* Accepted the way a build from before the roster projection accepted it (the live piece): the stage with no hook. */
  const registered = registry.planningPass("design-presence");
  const { project: _hook, ...withoutHook } = registered;
  registry.registerPlanningPass("design-presence", withoutHook);
  try {
    assert.equal((await accept("design-presence", presence.id)).body.projection.status, "none");
  } finally {
    registry.registerPlanningPass("design-presence", registered);
  }
  assert.deepEqual((await store.getStoryboardBoard(project.id)).casting ?? [], [], "the roster is empty, as on the live piece");

  const { state, until, stageCard, posts } = await mount(context, await store.getProject(project.id), "references");
  await until(/Write onto the board again/, () => stageCard("Who is in it"));
  await clickRendered(renderedButton(stageCard("Who is in it"), "Write onto the board again"));
  await until(/The accepted version was written again\. Written onto the board\./, () => stageCard("Who is in it"));
  assert.deepEqual(posts("/planning/design-presence/accept").map((entry) => entry.body), [{ artifactId: presence.id }], "the accept of the accepted version, by its id");
  assert.deepEqual((await store.getStoryboardBoard(project.id)).casting.map((card) => card.officialId), [wisp.id]);
  assert.deepEqual(state.project.storyboardBoard.casting.map((card) => card.officialId), [wisp.id], "the page read the project again, so the roster shows her");
});

test("an artist's look edit is stored as written, and its look board still shows the proofs the route drew from the parsed words", async (context) => {
  const project = await projectWithSong();
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: (await settle(project.id, "song-notes")).id });
  const draft = await settle(project.id, "look");
  /* As a person types it: a colour name in its own case, no hex, the places unkeyed and named by their key frames. */
  const content = structuredClone(draft.content);
  const A = content.pitches[0];
  A.palette = A.palette.map(({ hex: _hex, ...entry }, index) => (index === 0 ? { ...entry, name: "Steel Blue" } : entry));
  A.keyFrames = A.keyFrames.map((frame) => ({ ...frame, placeId: A.places.find((place) => place.id === frame.placeId).name }));
  A.places = A.places.map(({ id: _id, ...place }) => place);
  /* A pitch in the shape stored before set pieces existed: read as it is, and its board still draws (optional on read). */
  delete A.setPieces;
  delete A.layersVisible;
  delete A.escalation;
  const edit =(await routes.savePlanningArtistEdit(project.id, "look", { key: "", content: { ...content, chosen: "A" } })).body.artifact;
  assert.equal(artifacts.getPlanningArtifact(edit.id).content.pitches[0].palette[0].name, "Steel Blue", "stored as written");
  const prepared = await proofsRoute.POST(new Request(`http://sandbox/api/projects/${project.id}/planning/look/proofs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ artifactId: edit.id, letter: "A" }) }), { params: Promise.resolve({ projectId: project.id, stage: "look" }) });
  const { conceptIds } = await prepared.json();
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.match(board.concepts.find((concept) => concept.id === conceptIds[0]).style.join(", "), /palette of steel blue and brass/, "the route composes from the parsed pitch");
  for (const conceptId of conceptIds) {
    const concept = (await store.getProject(project.id)).storyboardBoard.concepts.find((entry) => entry.id === conceptId);
    const sha = conceptContract.storyboardConceptSourceSha256(conceptContract.storyboardConceptSourceSnapshot(project.id, concept));
    const runId = randomUUID();
    await store.claimStoryboardConceptRender(project.id, conceptId, runId, sha);
    await store.adoptStoryboardConceptRender(project.id, conceptId, runId, sha, { ref: { filename: `${conceptId}.png`, subfolder: "x", type: "output" }, width: 1344, height: 768 });
  }
  const { until, stageCard } = await mount(context, await store.getProject(project.id), "look");
  await until(/accepted · yours/, () => stageCard("Three pitches"));
  const versions = renderedNodes(stageCard("Three pitches"), (node) => node.props["aria-label"] === "Three pitches versions")[0];
  await clickRendered(renderedNodes(versions, (node) => node.type === "button" && /accepted · yours/.test(flat(node)))[0]);
  await until(/Version 2 · accepted · your edit/, () => stageCard("Three pitches"));
  const pitchA = renderedNodes(stageCard("Three pitches"), (node) => node.props["aria-label"] === "Pitch A")[0];
  assert.equal(renderedNodes(pitchA, (node) => node.type === "img").length, 4, "the four proofs, found by the words they were drawn from");
  assert.equal(renderedNodes(pitchA, (node) => node.props["aria-label"] === "Pitch A set pieces").length, 0, "a pitch with no set pieces shows none");
  const pitchB = renderedNodes(stageCard("Three pitches"), (node) => node.props["aria-label"] === "Pitch B")[0];
  assert.equal(renderedNodes(pitchB, (node) => node.props["aria-label"] === "Pitch B set pieces").length, 1, "beside one that has them");
  /* The empty section keeps its row, so Medium, Places and Cast below it still line up with B's. */
  const rowNames = (card) => cardRows(card).map((child) => child.props["data-row"]);
  assert.deepEqual(rowNames(pitchA), rowNames(pitchB), "the pitch without set pieces has the same rows as the one with them");
  const setPiecesRow = cardRows(pitchA).find((child) => child.props["data-row"] === "set-pieces");
  assert.equal([setPiecesRow.props.children].flat(Infinity).filter(Boolean).length, 0, "its set-pieces row is there, and empty");
});

test("on Look each pitch is a look board: four key frames drawn from its own words through the concept lane one Run at a time, its palette with every role in words and its colour across the song, and nothing is drawn while the GPU is busy", async (context) => {
  const project = await projectWithSong();
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: (await settle(project.id, "song-notes")).id });
  /* B's colour runs across all four sections of the song. */
  const arc = [{ sectionIndex: 0, group: "dusk" }, { sectionIndex: 1, group: "kiln" }, { sectionIndex: 2, group: "dusk" }, { sectionIndex: 3, group: "kiln" }];
  /* B names a held thing in a risk: a report (a risk is not drawn), so it stays on the version for its card to show. */
  planner.queue("look", lookAnswer({ pitches: [pitchA(), { ...pitchB(), paletteArc: arc, risks: [{ what: "She is holding a lamp by the kiln.", axis: "medium" }] }, pitchC()] }));
  const draft = await settle(project.id, "look");
  const pitches = look.parseLookV1(draft.content).value.pitches;
  /* The run-status hooks poll on the window's clock. */
  globalThis.window = { setInterval, clearInterval, addEventListener() {}, removeEventListener() {} };
  context.after(() => { delete globalThis.window; });
  const { state, draw, until, stageCard, posts, runtime } = await mount(context, await store.getProject(project.id), "look", { gpuBusy: "a clip render", withPlanning: true });
  const pitch = (letter) => renderedNodes(stageCard("Three pitches"), (node) => node.props["aria-label"] === `Pitch ${letter}`)[0];
  const board = () => renderedNodes(stageCard("Three pitches"), (node) => /lg:grid-cols-3/.test(node.props.className ?? ""))[0].props.children;
  await until(/Choose C/, () => stageCard("Three pitches"));

  for (const shown of pitches) {
    const card = pitch(shown.letter);
    const tiles = renderedNodes(card, (node) => node.type === "figure" && /^Key frame \d/.test(node.props["aria-label"] ?? ""));
    assert.equal(tiles.length, 4, `pitch ${shown.letter} shows four key frames`);
    shown.keyFrames.forEach((frame, index) => assert.ok(flat(tiles[index]).includes(frame.words), "not drawn yet: the frame's words stand in"));
    const swatches = renderedNodes(renderedNodes(card, (node) => node.props["aria-label"] === `Pitch ${shown.letter} palette`)[0], (node) => node.type === "li");
    assert.deepEqual(swatches.map((swatch) => renderedNodes(swatch, (node) => node.props.style?.backgroundColor)[0].props.style.backgroundColor), shown.palette.map((colour) => colour.hex), "a swatch per colour, painted with its hex");
    assert.deepEqual(swatches.map((swatch) => flat(swatch).trim()), shown.palette.map((colour) => `${colour.name} ${colour.role}`), "its name and its role, visible");
    /* IN FULL (design §4.8): the role is the words that say what the colour paints. Clamped to two lines, five
       of seven real roles were cut at 469px, the rest of each only in a `title` touch and keyboard never reach
       (2026-09-27). The row is one height across the cards through the subgrid, so a long role costs height. */
    shown.palette.forEach((colour, index) => {
      const role = renderedNodes(swatches[index], (node) => typeof node.type === "string" && renderedText(node.props.children) === colour.role)[0];
      assert.ok(role, `pitch ${shown.letter}: ${colour.name}'s role has its own element`);
      for (const node of [role, ...holdersOf(swatches[index], role)]) {
        assert.doesNotMatch(classOf(node), /\b(?:line-clamp-\d+|truncate|text-ellipsis|max-h-\S+|h-\d+)\b/, `pitch ${shown.letter}: ${colour.name}'s role is never cut`);
      }
    });
    const script = renderedNodes(card, (node) => node.props["aria-label"] === `Pitch ${shown.letter} colour script`)[0];
    assert.equal(renderedNodes(script, (node) => node.type === "li").length, look.pitchColourScript(shown).length, "one cell per section of its arc");
  }
  /* ONE ROW PER SECTION, THE SAME ROWS IN EVERY CARD (the owner's red lines, 2026-09-26): the board's
     subgrid lines a section up across the cards only while each card's children are exactly these rows,
     in this order, empty or not; a row one card lacks moves every later section of that card up. */
  const { PITCH_CARD_ROWS } = await runtime.load("@/components/director/pitch-look-board");
  const grid = renderedNodes(stageCard("Three pitches"), (node) => /lg:grid-cols-3/.test(node.props.className ?? ""))[0];
  assert.equal(grid.props.style["--rows"], PITCH_CARD_ROWS.length, "each card spans one grid row per section");
  for (const letter of ["A", "B", "C"]) {
    assert.deepEqual(cardRows(pitch(letter)).map((child) => child.props["data-row"]), [...PITCH_CARD_ROWS], `pitch ${letter}: every section a row, in order, even when empty`);
  }
  /* ONE PITCH AT A TIME BELOW lg (2026-09-27): stacked at 390px, B began 1,558px below A and C 2,673px below it. An A/B/C
     switch (hidden from lg) picks the one card shown; the others stay in the grid, hidden below lg only. */
  const pitchSwitch = () => renderedNodes(stageCard("Three pitches"), (node) => node.props.role === "tablist" && node.props["aria-label"] === "Pitch shown")[0];
  assert.ok(pitchSwitch(), "the board has an A/B/C switch");
  assert.deepEqual(renderedNodes(pitchSwitch(), (node) => node.props.role === "tab").map((node) => flat(node).trim()), ["A", "B", "C"]);
  const holders = renderedNodes(stageCard("Three pitches"), (node) => typeof node.type === "string" && renderedNodes(node, (inner) => inner.props.role === "tablist" && inner.props["aria-label"] === "Pitch shown").length === 1 && node.props.role !== "tablist");
  assert.match(classOf(holders.at(-1)), /(^|\s)lg:hidden(\s|$)/, "the switch is gone where all three sit side by side");
  const hiddenBelowLg = () => ["A", "B", "C"].filter((letter) => /(^|\s)max-lg:hidden(\s|$)/.test(classOf(pitch(letter))));
  assert.deepEqual(hiddenBelowLg(), ["B", "C"], "nothing chosen: A shows first");
  await clickRendered(renderedNodes(pitchSwitch(), (node) => node.props.role === "tab" && flat(node).trim() === "B")[0]);
  assert.deepEqual(hiddenBelowLg(), ["A", "C"], "B is shown, the others wait behind the switch");
  assert.equal(board().filter(Boolean).length, 3, "every card is still on the board, for lg and up");
  /* A FINDING SITS IN ITS PITCH'S OWN ROW, IN WORDS (2026-09-27): the list under the board printed the
     `pitches[1].risks[0].what` path twice, away from the pitch it is about. */
  const findingsRow = (letter) => cardRows(pitch(letter)).find((child) => child.props["data-row"] === "findings");
  assert.match(flat(findingsRow("B")), /report HANDS · risk 1 puts a hand on something \(holding a\)/, "B's finding, where and what, in B's card");
  assert.doesNotMatch(flat(findingsRow("A")), /HANDS/, "not on another pitch");
  assert.doesNotMatch(flat(stageCard("Three pitches")), /\b[a-zA-Z]+\[\d+\](?:\.[a-zA-Z]+)+/, "no `name[n].field` path anywhere on the look");
  const general = renderedNodes(stageCard("Three pitches"), (node) => node.props["aria-label"] === "Findings")[0];
  assert.doesNotMatch(flat(general), /HANDS/, "and not again under the board");
  assert.match(flat(general), /shown on (?:its pitch|their pitches)/, "the list says where the others are");
  const progress = (letter) => cardRows(pitch(letter)).find((child) => child.props["data-row"] === "progress");
  assert.equal([progress("A").props.children].flat(Infinity).filter(Boolean).length, 0, "nothing drawing: the progress row is kept, empty");
  /* EVEN SPACING: where the cards subgrid, the grid's own row gap would sit between all sixteen tracks, so a
     row empty in every card (progress, blocked) still cost 12px and frames-to-palette read 36px against 12px
     elsewhere (2026-09-27). The grid has no row gap wherever its cards subgrid; CardRow's pt-3 spaces them. */
  for (const letter of ["A", "B", "C"]) {
    const from = [...classOf(pitch(letter)).matchAll(/\b(sm|md|lg|xl):grid-rows-subgrid\b/g)].map((match) => match[1]);
    assert.equal(from.length, 1, `pitch ${letter} subgrids from one breakpoint`);
    assert.match(classOf(grid), new RegExp(`\\b${from[0]}:gap-y-0\\b`), `the board has no row gap from ${from[0]}, where pitch ${letter} lays its rows on the board's tracks`);
  }
  const cells =renderedNodes(renderedNodes(pitch("B"), (node) => node.props["aria-label"] === "Pitch B colour script")[0], (node) => node.type === "li");
  const hexes = (group) => pitches[1].palette.filter((colour) => colour.group === group).map((colour) => colour.hex).join(", ");
  assert.deepEqual(cells.map((cell) => cell.props.style.background), [`linear-gradient(to bottom, ${hexes("dusk")})`, `linear-gradient(to bottom, ${hexes("kiln")})`, `linear-gradient(to bottom, ${hexes("dusk")})`, `linear-gradient(to bottom, ${hexes("kiln")})`], "each section filled with its group's colours");
  assert.deepEqual(cells.map((cell) => flat(cell).trim()), ["1", "2", "3", "4"], "each key frame numbered in its section");
  assert.match(flat(pitch("A")), /No character reference is bound at the pitch stage/, "a cast frame says it is drawn from its words alone");

  /* Held while the GPU is busy: no proof is prepared, no Run admitted. */
  await until(/The GPU is busy: a clip render\. Drawing waits until it is free\./, () => stageCard("Three pitches"));
  assert.equal(renderedButton(pitch("B"), "Draw the look · GPU").props.disabled, true);
  assert.equal(renderedButton(stageCard("Three pitches"), "Draw all three looks · GPU").props.disabled, true);
  assert.equal(posts("/planning/look/proofs").length, 0, "nothing prepared while the GPU is busy");
  state.gpuBusy = null;
  for (let tick = 0; tick < 600 && renderedButton(pitch("B"), "Draw the look · GPU").props.disabled; tick += 1) {
    await until(/./);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  /* One pitch: prepared, then each frame admitted only after the last one's picture was read back. */
  await clickRendered(renderedButton(pitch("B"), "Draw the look · GPU"));
  const settled = async (pattern) => {
    for (let tick = 0; tick < 2400 && !pattern.test(flat(stageCard("Three pitches"))); tick += 1) {
      draw(); await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await until(pattern, () => stageCard("Three pitches"));
  };
  await settled(/Pitch B: 4 of 4 proofs drawn\./);
  assert.deepEqual(posts("/planning/look/proofs").map((entry) => entry.body), [{ artifactId: draft.id, letter: "B", engine: "z-image-turbo" }], "the shown version's pitch, with this machine's model");
  const previews = state.seen.filter((entry) => /\/concepts\/[^/]+\/preview$/.test(entry.path));
  const admitted = previews.filter((entry) => entry.method === "POST");
  assert.equal(admitted.length, 4, "one admission per key frame");
  for (let i = 1; i < admitted.length; i += 1) {
    const between = previews.slice(previews.indexOf(admitted[i - 1]) + 1, previews.indexOf(admitted[i]));
    assert.ok(between.some((entry) => entry.method === "GET" && entry.path === admitted[i - 1].path), "each picture landed before the next Run was admitted");
  }
  const concepts = state.project.storyboardBoard.concepts;
  pitches[1].keyFrames.forEach((_, index) => {
    const concept = look.pitchProofConcept(concepts, pitches[1], index);
    const tile = renderedNodes(pitch("B"), (node) => node.type === "figure" && /^Key frame \d/.test(node.props["aria-label"] ?? ""))[index];
    assert.equal(renderedNodes(tile, (node) => node.type === "img")[0].props.src, viewUrl(concept.art.ref, { width: 640 }), "the drawn proof on its tile");
    /* ITS FOCUS RING SHOWS (WCAG 2.4.7): .focusable draws 2px, 1px OUTSIDE the link, and the link fills the tile,
       so a tile that clips its overflow hid all four sides of the ring (2026-09-27, measured with a real Tab). */
    const link = renderedNodes(tile, (node) => node.type === "a" && node.props.title === "Open the proof at full size")[0];
    assert.match(classOf(link), /\bfocusable\b/, "the proof opens from a focusable link");
    assert.deepEqual(holdersOf(tile, link).map(classOf).filter((names) => /\boverflow-(?:hidden|clip)\b/.test(names)), [], "nothing between the tile and its link clips the focus ring");
    const words = renderedNodes(tile, (node) => node.type === "details")[0];
    assert.match(flat(words), /^\s*Words the model reads/);
    assert.equal(renderedText(renderedNodes(words, (node) => node.type === "p")[0]), worldConceptBlocks(look.pitchProofBlocks(pitches[1], index)), "the exact words its Run was drawn from");
  });
  assert.ok(renderedButton(pitch("B"), "Draw again · GPU"), "drawn: the pitch can be drawn again");

  /* All three: the pitches not drawn yet, one after another; B is already drawn. */
  await clickRendered(renderedButton(stageCard("Three pitches"), "Draw all three looks · GPU"));
  await settled(/Pitch C: 4 of 4 proofs drawn\./);
  assert.match(flat(stageCard("Three pitches")), /Pitch A: 4 of 4 proofs drawn\. Pitch B's proofs are already drawn\. Pitch C: 4 of 4 proofs drawn\./);
  assert.equal(state.seen.filter((entry) => entry.method === "POST" && /\/preview$/.test(entry.path)).length, 12, "twelve Runs, one a key frame");
  for (const letter of ["A", "B", "C"]) assert.equal(renderedNodes(pitch(letter), (node) => node.type === "img").length, 4);
  assert.equal(renderedButton(stageCard("Three pitches"), "Draw all three looks · GPU").props.disabled, true, "nothing left to draw");
  assert.equal(board().length, 3);
});
