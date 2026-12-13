import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAST_NAME, design, spec, timing } from "./fixtures/director-design-fixtures.mjs";

/**
 * PLAN-OWNED MOTION AND LANE, THROUGH THE REAL STORE (design §7.7, S29).
 *
 * A board section written by `replaceStoryboardSection` with the plan's
 * motion and lane, a shot built from one of its panels, then: the refresh
 * writes the planned clip words and the two-stage lane through `updateShot`,
 * and the shot PATCH route refuses a direct write of the motion or the length
 * while the panel is the Director's -- and takes it once a person has made the
 * panel's words their own. The store and route are the real ones, in the test
 * sandbox (`tests/setup.mjs`).
 */

/* The shot route imports "next/server", which resolves as "next/server.js" under plain Node (as in beat-cut-reaches-the-shots). */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const compose = await import("@/lib/projects/planning/compose-panel");
const { refreshProjectShotsFromStoryboardBoard } = await import("@/lib/projects/storyboard-build-server");
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/route");

async function plannedProject() {
  const project = await store.createProject({ name: "Planned motion" });
  const board = await store.createStoryboardBoard(project.id, "Planned motion");
  const result = compose.composeDirectorPanel({
    spec: spec(),
    design: design(),
    timing: timing(),
    artifactId: "artifact-1",
    runSeed: 7,
    mode: "director",
    castNames: [CAST_NAME],
  });
  assert.equal(result.ok, true);
  const panel = {
    ...result.panel,
    plan: {
      ...result.panel.plan,
      frame: { kind: "open", distance: "wide" },
      motion: { subject: null, envStems: ["the sodium lamps flicker"], move: "push-in", destination: "the payphone", layers: ["drums"] },
      lane: "cinemagraph",
    },
  };
  const written = await store.replaceStoryboardSection(project.id, 1, [panel], board.updatedAt);
  const stored = written.panels[0];
  const shot = await store.addShot(project.id, { label: "Panel 1", prompt: "The forecourt.", storyboardPanelId: stored.id, durationSeconds: 3 });
  return { project, panel: stored, shot };
}

function patch(projectId, shotId, body) {
  return route.PATCH(
    new Request("http://test", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId, shotId }) },
  );
}

test("the refresh writes the plan's clip words and the two-stage lane to a planned shot", async () => {
  const { project, panel, shot } = await plannedProject();
  const outcome = await refreshProjectShotsFromStoryboardBoard(project.id);
  assert.equal(outcome.outcome, "refreshed");
  assert.equal(outcome.refused.length, 0, JSON.stringify(outcome.refused));
  const after = (await store.getProject(project.id)).shots.find((entry) => entry.id === shot.id);
  assert.equal(after.motionPrompt, "The sodium lamps flicker. The view pushes slowly in toward the payphone.");
  assert.equal(after.ltxPackageId, "ltx25-i2v-two-stage", "cinemagraph is recorded on the plan and rendered two-stage until H17");
  assert.equal(after.durationSeconds, panel.holdSeconds, "the slot's bars, exactly");
  const again = await refreshProjectShotsFromStoryboardBoard(project.id);
  assert.equal(again.refreshed.length, 0, "idempotent");
});

test("a direct write of a planned shot's motion or length is refused; the artist's panel takes it", async () => {
  const { project, panel, shot } = await plannedProject();
  const refused = await patch(project.id, shot.id, { motionPrompt: "The camera holds still on a tripod." });
  assert.equal(refused.status, 409);
  const body = await refused.json();
  assert.deepEqual(body.directorOwned, ["motionPrompt"]);
  assert.match(body.error, /planned by the Director/);
  assert.equal((await patch(project.id, shot.id, { durationSeconds: 4 })).status, 409);
  /* The plan records a lane, so the lane is the plan's too: a change here was flipped back by the next refresh. */
  const lane = await patch(project.id, shot.id, { ltxPackageId: "ltx25-i2v-cinemagraph" });
  assert.equal(lane.status, 409);
  assert.deepEqual((await lane.json()).directorOwned, ["ltxPackageId"]);
  assert.equal((await patch(project.id, shot.id, { label: "Arrival" })).status, 200, "every other field is the shot's own");
  assert.equal((await store.getProject(project.id)).shots.find((entry) => entry.id === shot.id).motionPrompt ?? null, null, "nothing was written");

  await store.updateStoryboardPanel(project.id, panel.id, { sketchPrompt: `${panel.sketchPrompt} The artist's own line.` });
  const taken = await patch(project.id, shot.id, { motionPrompt: "The view drifts toward the pumps." });
  assert.equal(taken.status, 200, "an edited panel is the artist's, and so is its shot");
});

test("a hand board's shot takes any patch, as before", async () => {
  const project = await store.createProject({ name: "Hand board" });
  const shot = await store.addShot(project.id, { label: "Hand", prompt: "A wide street." });
  assert.equal((await patch(project.id, shot.id, { motionPrompt: "The view pushes in.", durationSeconds: 4 })).status, 200);
});

/*
 * A BRIDGE LANDS ON THE NEXT SHOT BY INDEX, and a board built in two passes
 * does not keep board order: `addShot` appends, so a landing built after a
 * later scene sits after it. The refresh judges the bridge against the shot
 * admission will land it on (review 2026-09-25): none here, so the two-stage
 * lane with its camera sentence, where board order would have pinned a bridge
 * admission then refuses ("nothing to land on").
 */
test("the refresh judges a planned bridge against the shot it will land on, not the next panel on the board", async () => {
  const WIDE = { kind: "open", distance: "wide" };
  const MEDIUM = { kind: "open", distance: "medium" };
  const panelOf = (sceneNumber, frame, lane, words) => {
    const result = compose.composeDirectorPanel({
      spec: spec({ frame, words }), design: design(), timing: timing({ sceneNumber }), artifactId: "artifact-1", runSeed: 7, mode: "director", castNames: [CAST_NAME],
    });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
    return {
      ...result.panel,
      plan: { ...result.panel.plan, frame, motion: { subject: null, envStems: ["the sodium lamps flicker"], move: "push-in", destination: "the payphone", layers: ["drums"] }, lane },
    };
  };
  async function twoScenes(name) {
    const project = await store.createProject({ name });
    const board = await store.createStoryboardBoard(project.id, name);
    const first = await store.replaceStoryboardSection(project.id, 1, [
      panelOf(1, WIDE, "bridge", "The empty forecourt under the flickering canopy, the pumps standing in a row."),
      panelOf(1, MEDIUM, "i2v", "The pumps nearer under the canopy, the payphone beyond them in its hood."),
    ], board.updatedAt);
    const written = await store.replaceStoryboardSection(project.id, 2, [panelOf(2, WIDE, "i2v", "The forecourt again after the storm, puddles under the canopy.")], first.updatedAt);
    const sceneOne = written.panels.filter((panel) => panel.sceneNumber === 1).sort((a, b) => a.order - b.order);
    return { project, bridge: sceneOne[0], landing: sceneOne[1], later: written.panels.find((panel) => panel.sceneNumber === 2) };
  }
  const shotFor = (projectId, panel, label) => store.addShot(projectId, { label, prompt: "x", storyboardPanelId: panel.id, sceneNumber: panel.sceneNumber, durationSeconds: 3 });
  const bridgeLane = async (projectId, shotId) => (await store.getProject(projectId)).shots.find((entry) => entry.id === shotId);

  /* Built in one pass: the landing's shot follows the bridge's, and the bridge is kept. */
  const control = await twoScenes("One pass");
  await shotFor(control.project.id, control.bridge, "Bridge");
  await shotFor(control.project.id, control.landing, "Landing");
  await shotFor(control.project.id, control.later, "Scene two");
  /* The plan the refresh computed: this host (the suite's 5090) refuses to WRITE a Spark-only pin, which is the store's rule, not the plan's. */
  const planned = (outcome, panel) => outcome.plan.shots.find((shot) => shot.panelId === panel.id);
  const controlOutcome = await refreshProjectShotsFromStoryboardBoard(control.project.id);
  assert.equal(planned(controlOutcome, control.bridge).ltxPackageId, "ltx25-i2v-bridge", "the control: a landing to land on");
  assert.equal(planned(controlOutcome, control.bridge).motionPrompt, "The sodium lamps flicker.");

  /* Built in two passes: scene 2 was built before the landing, so the landing's shot comes after it. */
  const split = await twoScenes("Two passes");
  const stranded = await shotFor(split.project.id, split.bridge, "Bridge");
  await shotFor(split.project.id, split.later, "Scene two");
  await shotFor(split.project.id, split.landing, "Landing");
  const splitOutcome = await refreshProjectShotsFromStoryboardBoard(split.project.id);
  assert.equal(planned(splitOutcome, split.bridge).ltxPackageId, "ltx25-i2v-two-stage");
  assert.equal(splitOutcome.refused.length, 0, JSON.stringify(splitOutcome.refused));
  const after = await bridgeLane(split.project.id, stranded.id);
  assert.equal(after.ltxPackageId, "ltx25-i2v-two-stage", "its shot has nothing to land on in its scene");
  assert.equal(after.motionPrompt, "The sodium lamps flicker. The view pushes slowly in toward the payphone.", "and it renders two-stage with its camera sentence");
});
