import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

/**
 * THE CAMERA DESTINATION, FOLLOWED FROM EVERY WRITER TO THE CLIP TEXT.
 *
 * Wire-through audit, 2026-09-22. The destination has a registry template, a
 * panel field, a validator, a DP that writes it, a route that accepts it and
 * a shot plan that composes it — and unit tests on each. What no test asked is
 * whether the value SURVIVES THE STORE: `updateStoryboardPanel` copies each
 * field by name, and the route's field whitelist is a list of names. A key
 * added to the type, the validator, the DP and the composer but not to those
 * two lists is validated, reported as applied, and written nowhere — the same
 * shape as the speed slot and the bridge's `endImage` (handoff 2026-09-22).
 *
 * So this test drives the real sandboxed store through each writer and reads
 * the composed motion prompt at the end. Every assertion here failed before
 * the store and the whitelist learned the key.
 */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "camera-destination-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const DP = await import("@/lib/projects/dp-pass");
const { planStoryboardShots } = await import("@/lib/projects/storyboard-shot-plan");
const { storyboardCameraMove, validateStoryboardCameraDestination } = await import("@/lib/projects/storyboard-board-types");
const { PATCH: patchPanel } = await import("../app/api/projects/[projectId]/storyboard-board/panels/[panelId]/route.ts");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

/* §8as's concrete destination, the one that produced a real upward move. */
const DESTINATION = "the concrete ceiling and the lamps burning above";

async function tiltUpPanel() {
  const project = await store.createProject({ name: `Destination ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "Underpass");
  const panel = await store.addStoryboardPanel(project.id, {
    beat: "he looks up",
    sketchPrompt: "a man waist-up in a wet underpass, lamps overhead",
    camera: "tilt-up",
  });
  return { project, panel };
}

async function stored(projectId, panelId) {
  const board = await store.getStoryboardBoard(projectId);
  return board.panels.find((panel) => panel.id === panelId);
}

test("the fixture is a move that publishes a destination template, and the phrase passes the validator", () => {
  assert.ok(storyboardCameraMove("tilt-up").destinationTemplate, "tilt-up must carry a destinationTemplate or nothing below is a wire-through");
  assert.equal(validateStoryboardCameraDestination(DESTINATION), null);
});

test("the store writes the destination, and an empty string clears it", async () => {
  const { project, panel } = await tiltUpPanel();
  const written = await store.updateStoryboardPanel(project.id, panel.id, { cameraDestination: DESTINATION });
  assert.equal(written.cameraDestination, DESTINATION, "the returned panel carries the destination");
  assert.equal((await stored(project.id, panel.id)).cameraDestination, DESTINATION, "and so does the stored one");
  const cleared = await store.updateStoryboardPanel(project.id, panel.id, { cameraDestination: "" });
  assert.equal(cleared.cameraDestination, undefined, "blank clears, like the motion line");
  assert.equal("cameraDestination" in (await stored(project.id, panel.id)), false, "absent on disk, not an empty string");
});

test("the panel route accepts the destination and the store keeps it", async () => {
  const { project, panel } = await tiltUpPanel();
  const response = await patchPanel(
    new Request(`http://cockpit.test/api/projects/${project.id}/storyboard-board/panels/${panel.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cameraDestination: DESTINATION }),
    }),
    { params: Promise.resolve({ projectId: project.id, panelId: panel.id }) },
  );
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const body = JSON.parse(text);
  assert.equal(body.panel.cameraDestination, DESTINATION, "the response echoes what was stored, not what was sent");
  assert.equal((await stored(project.id, panel.id)).cameraDestination, DESTINATION);
});

test("the DP's accepted destination lands on the panel and is reported from the stored panel", async () => {
  const { project, panel } = await tiltUpPanel();
  const result = await DP.applyDpChanges(project.id, [{
    panelId: panel.id,
    before: { motion: "", camera: "tilt-up", subjectArrows: [], cameraDestination: "" },
    cameraDestination: DESTINATION,
    note: "name the ceiling",
  }]);
  assert.equal(result.outcome, "applied", JSON.stringify(result));
  assert.deepEqual(result.refused, [], `nothing may be refused: ${JSON.stringify(result.refused)}`);
  assert.equal(result.applied[0].cameraDestination, DESTINATION, "the applied report reads the stored panel");
  assert.equal((await stored(project.id, panel.id)).cameraDestination, DESTINATION);
});

test("the shot plan composes the stored destination into the clip text", async () => {
  const { project, panel } = await tiltUpPanel();
  await store.updateStoryboardPanel(project.id, panel.id, { cameraDestination: DESTINATION });
  const plan = planStoryboardShots({ board: await store.getStoryboardBoard(project.id), characters: [] });
  const shot = plan.shots.find((candidate) => candidate.panelId === panel.id) ?? plan.shots[0];
  assert.match(shot.motionPrompt, /ending on the concrete ceiling and the lamps burning above/, shot.motionPrompt);
  assert.doesNotMatch(shot.motionPrompt, /what stands above/, "the generic registry phrase is not what reaches the clip");
});

test("the DP apply route judges the destination it is handed: a relational phrase is refused, not stored", async () => {
  const { project, panel } = await tiltUpPanel();
  const result = await DP.applyDpChanges(project.id, [{
    panelId: panel.id,
    before: { motion: "", camera: "tilt-up", subjectArrows: [], cameraDestination: "" },
    cameraDestination: "what stands above the opening frame",
    note: "",
  }]);
  assert.equal(result.applied.length, 0, "nothing was written");
  assert.match(result.refused[0]?.reason ?? "", /Name the thing, not a relation/, JSON.stringify(result.refused));
  assert.equal("cameraDestination" in (await stored(project.id, panel.id)), false, "the panel never carried the relational phrase");
});
