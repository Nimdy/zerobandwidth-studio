/**
 * THE PROJECT WORKSPACE SHELL (components/workspace/*; owner, 2026-11-16: "make this … thing cutting edge ...
 * the one area that people will be making an feeling alive").
 *
 * Held here:
 *   1. the hero carries the film's own latest picture: the still of the shot touched last (and its take, played under
 *      the title), else the first drawn board panel, else the studio's own light; it generates and chooses nothing;
 *   2. the reel's frames read the Director program the sidebar reads: done, the next step, the stage the artist is on,
 *      and the strip's fill; each frame's words are its stage name alone, and pressing one opens that stage;
 *   3. Brief, Look, References and Board each open on their composed stage canvas, the Film's next step first in it;
 *      Still, Motion and Edit do not;
 *   4. mounting and moving between stages writes nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { directorProgram } from "@/lib/director/program";

const ref = (filename) => ({ filename, subfolder: "tests", type: "output" });
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const hero = (tree) => renderedNodes(tree, (node) => node.type === "header" && node.props["data-workspace-hero"] !== undefined)[0];
const reel = (tree) => renderedNodes(tree, (node) => node.props["aria-label"] === "Production stages")[0];
const stageOf = (tree) => renderedNodes(tree, (node) => node.props["data-stage"])[0]?.props["data-stage"];

const names = ["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-place", "film-design-props", "film-scenes", "film-shots"];
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
  findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const table = () => names.map((stage, order) => ({ stage, applicable: true, kind: stage.replace("film-", "film."), passVersion: `${stage}@1`, schemaVersion: 1, order, keyed: false,
  choosable: stage === "film-look", projects: false, keysError: null, keys: [stage === "film-notes" ? key({ status: "accepted", acceptedId: "notes-1", acceptedVersion: 1, locked: true }) : key({ status: stage === "film-look" ? "ready" : "waiting-upstream" })] }));
const film = (extra = {}) => ({ ...mkProject([]), id: "film-shell", kind: "visual", song: null, castPolicy: "none", fps: 25, targetDurationSeconds: 20, brief: "A woman crosses the deep core.",
  treatment: "She arrives, listens to the machines, and moves on.", updatedAt: "2026-11-16T10:00:00.000Z", ...extra });

async function mounted(context, rows = table()) {
  const client = await mountedArtistWorkspace(context, { handle: (url, options = {}) => {
    assert.equal(options.method ?? "GET", "GET", "the workspace shell writes nothing");
    if (String(url).endsWith("/planning")) return Response.json({ projectId: "film-shell", stages: rows });
    if (String(url).endsWith("/active-work")) return Response.json({ shots: [] });
    throw new Error(`unexpected read ${url}`);
  } });
  return client;
}
async function settle(client, project) {
  let tree;
  for (let tick = 0; tick < 6; tick += 1) { tree = client.draw(project); await client.runtime.flushEffects(); }
  return client.draw(project);
}

test("the hero carries the film's latest still and take, else its first board sketch, else the studio's light, and chooses nothing", async (context) => {
  const older = { ...mkShot({ id: "older", index: 0, label: "1 Arrival", keyframe: ref("arrival-still.png") }), updatedAt: "2026-11-15T09:00:00.000Z" };
  const latest = { ...mkShot({ id: "latest", index: 1, label: "2 Listening", keyframe: ref("listening-still.png"), clip: ref("listening-take.mp4") }), updatedAt: "2026-11-16T09:00:00.000Z" };
  /* The hero itself, as the workspace hands it its heading: a film with shots would open the workspace on Motion. */
  const runtime = await componentRuntime();
  context.after(() => runtime.dispose());
  const { WorkspaceHero, workspaceBackdrop } = await runtime.load("@/components/workspace/workspace-hero");
  const drawHero = (project) => hero(runtime.render(WorkspaceHero, { project, heading: { type: "h1", props: { children: project.name } },
    runtimeWords: "0:12 runtime", runtimeSeconds: 12, targetSeconds: 20, actions: null }));
  const withTake = film({ shots: [older, latest] });
  assert.deepEqual(workspaceBackdrop(withTake), { still: latest.keyframe, clip: latest.clip, caption: "Latest take · 2 Listening" }, "the shot touched last, not the first in film order");
  let header = drawHero(withTake);
  assert.equal(header.props["data-workspace-hero"], "take");
  const pictures = renderedNodes(header, (node) => node.type === "img").map((node) => node.props.src);
  assert.ok(pictures.length >= 1 && pictures.every((src) => src.includes("listening-still.png")), `the latest still, not an older one: ${pictures}`);
  assert.match(renderedNodes(header, (node) => node.type === "video")[0].props.src, /listening-take\.mp4/);
  assert.equal(renderedNodes(header, (node) => node.type === "video")[0].props.muted, true, "the take plays muted");
  assert.match(flat(header), /Latest take · 2 Listening/);
  assert.match(flat(header), /2 shots/);
  assert.match(flat(header), /target 0:20/);

  const panel = { id: "p1", order: 0, sceneNumber: 1, beat: "Arrival", sketchPrompt: "", camera: "static", motion: "", seed: 1, subjectArrows: [], art: { runId: "r", ref: ref("panel-sketch.png"), width: 1, height: 1, sourceSha256: "x", settledAt: "" }, createdAt: "", updatedAt: "" };
  header = drawHero(film({ storyboardBoard: { version: 1, id: "board", title: "Board", panels: [panel], createdAt: "", updatedAt: "" } }));
  assert.equal(header.props["data-workspace-hero"], "still");
  assert.match(renderedNodes(header, (node) => node.type === "img")[0].props.src, /panel-sketch\.png/);
  assert.equal(renderedNodes(header, (node) => node.type === "video").length, 0, "a sketch has no take");
  assert.match(flat(header), /Board sketch · panel 1/);

  /* Mounted in the workspace: an empty film shows the studio's light under its one title, and nothing is written. */
  const client = await mounted(context);
  header = hero(await settle(client, film()));
  assert.equal(header.props["data-workspace-hero"], "light");
  /* With nothing to show above the title, the hero is no taller than its title (no empty band over a new film). */
  assert.doesNotMatch(String(header.props.className), /\bmin-h-40\b|\bpt-14\b/);
  assert.equal(renderedNodes(header, (node) => node.type === "img" || node.type === "video").length, 0, "no picture is invented for an empty film");
  assert.equal(renderedNodes(header, (node) => node.type === "h1").length, 1);
  assert.match(flat(header), /0 shots/);
  assert.ok(client.requests.every((request) => (request.options.method ?? "GET") === "GET"));
});

test("the reel's frames read the Director program: done, next and the stage on, its fill, and its words are the stage names alone", async (context) => {
  const client = await mounted(context);
  const project = film();
  let tree = await settle(client, project);
  const frames = () => renderedNodes(reel(tree), (node) => node.type === "button");
  assert.deepEqual(frames().map((node) => flat(node)), ["Brief", "Look", "References", "Board", "Still", "Motion", "Edit"], "a frame's number and check are drawn, not said");
  const program = directorProgram(project, [], { planningStages: table() });
  assert.equal(program.current.stage, "look", "the fixture's next step is on Look");
  const expected = ["brief", "look", "references", "board", "still", "motion", "edit"].map((stage) => {
    const steps = program.steps.filter((step) => step.stage === stage);
    return program.current?.stage === stage ? "next" : steps.length > 0 && steps.every((step) => step.done) ? "done" : undefined;
  });
  assert.deepEqual(frames().map((node) => node.props["data-status"]), expected, "the same program the sidebar reads");
  assert.equal(frames()[0].props["data-status"], "done", "Brief is done once its notes are accepted and its clock is valid");
  assert.equal(frames()[1].props["data-status"], "next");
  assert.match(frames()[1].props.title, /^The style your whole film is drawn in\. Your next step is here\.$/);
  assert.equal(reel(tree).props["data-done"], expected.filter((status) => status === "done").length, "the strip fills as frames are done");
  assert.equal(frames().filter((node) => node.props["aria-current"] === "step").length, 1, "one frame is the stage on");

  await clickRendered(renderedButton(reel(tree), "Board"));
  tree = await settle(client, project);
  assert.equal(stageOf(tree), "board");
  assert.equal(renderedButton(reel(tree), "Board").props["aria-current"], "step");
  assert.ok(client.requests.every((request) => (request.options.method ?? "GET") === "GET"), "moving between stages writes nothing");
});

test("Brief, Look, References and Board each open on their composed stage canvas with the Film's next step first; Still, Motion and Edit do not", async (context) => {
  const client = await mounted(context);
  const project = film();
  let tree = await settle(client, project);
  for (const [label, composed] of [["Brief", true], ["Look", true], ["References", true], ["Board", true], ["Still", false], ["Motion", false], ["Edit", false]]) {
    await clickRendered(renderedButton(reel(tree), label));
    tree = await settle(client, project);
    const canvas = renderedNodes(tree, (node) => node.props["data-stage-canvas"] !== undefined)[0];
    if (!composed) { assert.equal(canvas, undefined, `${label} keeps its own surface`); continue; }
    assert.equal(canvas.props["data-stage-canvas"], label.toLowerCase());
    const inside = renderedNodes(canvas, () => true);
    const card = inside.find((node) => node.props.component === "@/components/director/film-next-step:FilmNextStep");
    assert.ok(card, `${label}: the next step leads the stage`);
    assert.equal(card.props.tab, label.toLowerCase());
    assert.equal(card.props.slim, false, `${label}: before any look is written the whole card leads (on Look its button pitches the three looks)`);
    const work = inside.find((node) => /:(ProjectBrief|PlanningCard|ProjectRoster|StoryboardBoard)$/.test(node.props.component ?? ""));
    assert.ok(work && inside.indexOf(card) < inside.indexOf(work), `${label}: the next step comes before the stage's own work`);
    assert.equal(renderedNodes(tree, (node) => node.props["data-director-next"] !== undefined).length, 0, `${label}: one next step, not a second bar`);
  }
  /* Still before any Shot exists leads with the same card (2026-11-18), never the card and the bar together. */
  await clickRendered(renderedButton(reel(tree), "Still"));
  tree = await settle(client, project);
  assert.equal(renderedNodes(tree, (node) => node.props.component === "@/components/director/film-next-step:FilmNextStep")[0]?.props.tab, "still", "with no Shot yet, Still leads with the film's next step");
  assert.equal(renderedNodes(tree, (node) => node.props["data-director-next"] !== undefined).length, 0, "and not a second Next bar");
  await clickRendered(renderedButton(reel(tree), "Edit"));
  tree = await settle(client, project);
  assert.equal(renderedNodes(tree, (node) => node.props["data-director-next"] !== undefined).length, 1, "outside the planning stages and the empty production stages the Next bar leads below xl");
});

test("Film Look is one screen: the next step on one line once the looks are written, the looks, your world, and the planning card under one closed disclosure", async (context) => {
  const rows = table().map((row) => (row.stage === "film-look" ? { ...row, keys: [key({ status: "draft", draftIds: ["look-1"] })] } : row));
  const client = await mounted(context, rows);
  let tree = await settle(client, film());
  assert.equal(stageOf(tree), "look", "a story with no board resumes on Look");
  const canvas = renderedNodes(tree, (node) => node.props["data-stage-canvas"] === "look")[0];
  const named = (name) => (node) => (node.props.component ?? "").endsWith(`:${name}`);
  const order = renderedNodes(canvas, (node) => /:(FilmNextStep|WorldTray|LookStudio|PlanningCard)$/.test(node.props.component ?? "")).map((node) => node.props.component.split(":")[1]);
  assert.deepEqual(order, ["FilmNextStep", "LookStudio", "WorldTray", "PlanningCard"], "the step, the looks to choose from, your world, then the planning");
  assert.equal(renderedNodes(canvas, named("FilmNextStep"))[0].props.slim, true, "the looks are written: the step is one line");
  const disclosure = renderedNodes(canvas, (node) => node.type === "details" && node.props["data-look-planning"] !== undefined)[0];
  assert.equal(renderedNodes(disclosure, named("PlanningCard")).length, 1, "runs, versions, the style lock and casting forms are one press away");
  assert.notEqual(disclosure.props.open, true, "and closed");
  const studio = renderedNodes(canvas, named("LookStudio"))[0];
  assert.deepEqual(studio.props.table.stages, rows, "the looks read the workspace's one planning table");
  assert.deepEqual(studio.props.library, { resolved: false, locations: [], characters: [], changed: [] }, "no resolver answered and nothing is picked: the library is empty, not invented, and nothing was swapped or removed");
  assert.ok(client.requests.some((request) => /\/api\/projects\/film-shell\/film-library$/.test(String(request.url))), "the film's library is read on Look");
});
