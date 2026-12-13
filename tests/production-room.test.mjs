import assert from "node:assert/strict";
import { test } from "node:test";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { viewUrl } from "@/lib/api-client";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";

const packages = await readLtxShotWorkflowPackages();

/**
 * THE PRODUCTION ROOM (owner, 2026-11-16: "make this … thing cutting edge... the one area that people will be
 * making an feeling alive"). Still, Motion and Edit share one language: the film as a strip of frames that is the way
 * between shots, each shot's state in one word, what is rendering now said live, and the direction as numbered steps
 * with the one to do now lit. Presentation only: these tests read what is shown and prove nothing new is requested.
 */

const shots = () => [
  mkShot({ id: "a", index: 1, label: "Arrival", keyframe: null }),
  mkShot({ id: "b", index: 2, label: "Listening", keyframe: ref("b.png") }),
  { ...mkShot({ id: "c", index: 3, label: "Stillness", keyframe: ref("c.png") }), clip: ref("c.mp4"), status: "completed" },
  { ...mkShot({ id: "d", index: 4, label: "Onward", keyframe: ref("d.png") }), clip: ref("d.mp4"), status: "approved" },
  { ...mkShot({ id: "e", index: 5, label: "Coda", keyframe: ref("e.png") }), status: "rendering", stage: "clip", promptId: "run-e" },
];

test("each shot's state is one word read from its own record: work in flight first, then a failure, then how far it got", async () => {
  const runtime = await componentRuntime();
  const { shotProductionState, filmTally } = await runtime.load("@/components/production/production-kit");
  const [a, b, c, d, e] = shots();
  assert.deepEqual([a, b, c, d, e].map((shot) => shotProductionState(shot).key), ["empty", "still", "clip", "kept", "rendering"]);
  assert.equal(shotProductionState(e).label, "Animating");
  assert.equal(shotProductionState({ ...b, status: "rendering", stage: "keyframe" }).label, "Drawing");
  assert.equal(shotProductionState({ ...c, status: "queued" }).key, "queued", "queued work leads even over a clip it already has");
  assert.equal(shotProductionState({ ...c, status: "failed" }).key, "failed", "a failed retake is said, not hidden behind the old clip");
  assert.equal(shotProductionState({ ...b, stage: "failed" }).key, "failed");
  assert.equal(shotProductionState({ ...c, status: "approved", clip: null }).key, "still", "kept needs a clip to keep");
  assert.deepEqual(filmTally(shots()), { total: 5, stills: 4, clips: 2, kept: 1, live: 1 });
  runtime.dispose();
});

test("the docked film is every shot in film order, its picture and state, and choosing one is its only action", async () => {
  const runtime = await componentRuntime();
  const { ProductionFilmstrip } = await runtime.load("@/components/production/production-filmstrip");
  const chosen = [];
  const project = mkProject([...shots()].reverse());
  const tree = runtime.render(ProductionFilmstrip, { project, selectedShotId: "c", onSelect: (id) => chosen.push(id) });
  assert.equal(tree.props["aria-label"], "The film, docked");
  assert.equal(tree.props["data-dock-source"], "shots", "with no plan and no board, the shots in their own order");
  const strip = renderedNodes(tree, (node) => node.props["aria-label"] === "Shots in film order")[0];
  const frames = renderedNodes(strip, (node) => node.type === "button");
  assert.deepEqual(frames.map((node) => renderedText(node).match(/Arrival|Listening|Stillness|Onward|Coda/)[0]), ["Arrival", "Listening", "Stillness", "Onward", "Coda"], "film order, not storage order");
  assert.deepEqual(frames.map((node) => node.props["aria-pressed"]), [false, false, true, false, false], "the shot on the stage is pressed");
  assert.deepEqual(frames.map((node) => renderedNodes(node, (inner) => inner.props["data-production-state"])[0].props["data-production-state"]), ["empty", "still", "clip", "kept", "rendering"]);
  const picture = renderedNodes(frames[1], (node) => node.props["data-dock-picture"] === "still")[0];
  assert.ok(picture?.props.style.backgroundImage.includes(viewUrl(ref("b.png"), { width: 320 })), "a frame shows its still");
  assert.match(renderedText(frames[0]), /No still yet/, "and says when there is none");
  /* Every frame is as long as its shot runs: five six-second shots, each a fifth of the film. */
  assert.deepEqual(renderedNodes(strip, (node) => node.type === "li").map((node) => node.props.style.width), ["20%", "20%", "20%", "20%", "20%"]);
  assert.ok(renderedNodes(frames[4], (node) => /\bzb-prod-scan\b/.test(node.props.className ?? "")).length, "a frame being animated shows it live");
  assert.match(renderedText(tree).replace(/\s+/g, " "), /Stills 4 ?\/ ?5.*Clips 2 ?\/ ?5.*Kept 1 ?\/ ?5/, "the film's counts");
  await clickRendered(frames[3]);
  assert.deepEqual(chosen, ["d"]);
  runtime.dispose();
});

test("the render deck says which shot is rendering now and what it is doing, and starts nothing", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime({ clientModules: ["@/components/project-render-queue"] });
  t.after(() => runtime.dispose());
  const { ProjectRenderQueue } = await runtime.load("@/components/project-render-queue");
  const project = mkProject(shots());
  const verbs = { busy: null, watch: null, landed: 0, failed: [], refused: [], summary: null, run: () => assert.fail("no verb runs") };
  const tree = runtime.render(ProjectRenderQueue, { project, onProjectUpdated() {}, only: "clips", controller: verbs });
  assert.equal(tree.props["data-live"], "true");
  const live = renderedNodes(tree, (node) => node.props["data-live-shot"] === "e")[0];
  assert.match(renderedText(live).replace(/\s+/g, " "), /05 Coda · Animating/);
  const idle = runtime.render(ProjectRenderQueue, { project: mkProject(shots().slice(0, 4)), onProjectUpdated() {}, only: "clips", controller: verbs });
  assert.equal(idle.props["data-live"], undefined, "nothing in flight, nothing live");
});

test("on Still and Motion the filmstrip leads with the stage's render deck under it; on Edit the cut's own timeline is the strip", async (context) => {
  const project = { ...mkProject(shots()), castPolicy: "none", name: "The room" };
  /* Reads only: the ledger, and whatever a mounted stage reads about its shot (answered as absent). */
  const handle = (url, options) => {
    assert.equal(options.method ?? "GET", "GET", "navigation is not project mutation");
    return url.endsWith("/active-work") ? Response.json({ shots: [] }) : Response.json({ error: "absent in this test" }, { status: 404 });
  };
  const client = await mountedArtistWorkspace(context, { search: "?stage=still&shot=b", handle });
  let tree = client.draw(project, { ltxWorkflowPackages: packages }); await client.runtime.flushEffects(); tree = client.draw(project, { ltxWorkflowPackages: packages });
  const strip = () => renderedNodes(tree, (node) => node.props["aria-label"] === "Shots in film order")[0];
  const queue = () => renderedNodes(tree, (node) => node.props.component === "@/components/project-render-queue:ProjectRenderQueue");
  assert.ok(strip(), "Still has the filmstrip");
  assert.equal(queue().length, 1); assert.equal(queue()[0].props.only, "keyframes");
  const pressed = renderedNodes(strip(), (node) => node.type === "button" && node.props["aria-pressed"] === true);
  assert.equal(pressed.length, 1); assert.match(renderedText(pressed[0]), /Listening/, "the deep-linked shot is the one on the stage");
  await clickRendered(renderedNodes(strip(), (node) => node.type === "button" && /Onward/.test(renderedText(node)))[0]);
  tree = client.draw(project, { ltxWorkflowPackages: packages });
  assert.equal(renderedNodes(tree, (node) => node.props.component === "@/components/shot-creative-editor:ShotCreativeEditor")[0].props.shot.id, "d", "choosing a frame opens that shot");
  assert.match(client.location.search, /shot=d/, "and says so in the address");

  await clickRendered(renderedButton(tree, "Motion"));
  tree = client.draw(project, { ltxWorkflowPackages: packages });
  assert.ok(strip(), "Motion has the filmstrip");
  assert.equal(queue().length, 1); assert.equal(queue()[0].props.only, "clips");
  assert.equal(renderedNodes(tree, (node) => node.props.component === "@/components/shot-card:ShotCard" || node.props["data-motion-room"] !== undefined).length >= 1, true);

  await clickRendered(renderedButton(tree, "Edit"));
  tree = client.draw(project, { ltxWorkflowPackages: packages });
  assert.equal(strip(), undefined, "Edit's timeline is its strip");
  assert.match(renderedText(renderedNodes(tree, (node) => node.props["data-film-tally"] !== undefined)[0]).replace(/\s+/g, " "), /Kept 1 ?\/ ?5/, "the cut's counts lead Edit");
  assert.equal(client.requests.filter((request) => (request.options.method ?? "GET") !== "GET").length, 0, "navigating the film writes nothing");
});

/* The still room's steps light the one to do now from the panel's own gates; nothing here changes a gate. */
test("the still room lights the step to do now and says the next action under the picture", async (t) => {
  const shot = { ...mkShot({ keyframe: ref("art.png") }), keyframeRunId: "run-1" };
  const project = mkProject([shot]);
  const projection = { project, shot, accepted: null, status: "unreviewed", reason: null, expected: "a".repeat(64),
    options: { identities: [], drawing: null, plate: { ref: shot.keyframe, shotId: shot.id, runId: "run-1" }, projectTreatment: "" },
    draft: { version: 1, composition: { source: "words", text: "A room" }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "" } };
  t.mock.method(globalThis, "fetch", async (url) => String(url).includes("/still-provenance") ? Response.json({ provenance: null })
    : String(url).includes("/still-legibility") ? Response.json({ shotId: shot.id, keyframeFilename: null, castCount: 0, legibility: null })
    : Response.json(projection));
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-creative-editor"] });
  t.after(() => runtime.dispose());
  const { ShotCreativeEditor } = await runtime.load("@/components/shot-creative-editor");
  const draw = () => runtime.render(ShotCreativeEditor, { project, shot, onProjectUpdated() {}, onShotUpdated() {} });
  draw(); await runtime.flushEffects();
  const steps = (tree) => renderedNodes(tree, (node) => node.props["data-production-step"] !== undefined).map((node) => node.props["data-step-state"]);
  const next = (tree) => renderedText(renderedNodes(tree, (node) => node.props["data-next-action"] !== undefined)[0]);
  let tree = draw();
  assert.deepEqual(steps(tree), ["done", "current", "todo", "todo"], "no words yet: the instruction is the step");
  assert.match(next(tree), /exact instruction \(step 2\)/);
  const screen = renderedNodes(tree, (node) => node.props["data-production-screen"] !== undefined)[0];
  assert.ok(renderedNodes(screen, (node) => node.type === "img" && node.props.src === viewUrl(shot.keyframe)).length, "the current still is on the screen");
  renderedNodes(tree, (node) => node.props["aria-label"] === "Exact still instruction")[0].props.onChange({ target: { value: "A quiet room at dawn." } });
  tree = draw();
  assert.deepEqual(steps(tree), ["done", "done", "current", "todo"], "words written: review is the step");
  assert.match(next(tree), /preview the exact inputs/i);
  assert.equal(renderedButton(tree, "Render accepted still").props.disabled, true, "lighting a step never opens a gate");
});
