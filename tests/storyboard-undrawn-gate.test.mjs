import { randomUUID } from "node:crypto";
import { register } from "node:module";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

/**
 * EVERY PANEL IS SKETCHED BEFORE THE BOARD IS APPROVED OR BUILT (owner, 2026-12-08, paraphrased: it should never have
 * let the sketches be skipped). "The Last Relay" went from its shot lists to an approved, built board with all 25 panels reading
 * "no sketch yet". Approval and build are refused while a panel has no sketch or one still drawing, through the store's
 * one approval writer and the build, and the Film card asks for the drawings first.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-undrawn-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const store = await import("@/lib/projects/store");
const build = await import("@/lib/projects/storyboard-build-server");
const buildRoute = await import("@/app/api/projects/[projectId]/storyboard-board/build/route");
const { storyboardUndrawnPanels, storyboardUndrawnRefusal } = await import("@/lib/projects/storyboard-undrawn");
const { filmBoardBuildState, filmNextStep } = await import("@/lib/director/film-next-step");
const { drawEveryPanel } = await import("./board-drawn-fixture.mjs");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const DB_FILE = path.join(dataDir, "db.json");
async function patchStored(projectId, mutate) {
  const db = JSON.parse(await fs.readFile(DB_FILE, "utf8"));
  mutate(db.projects.find((p) => p.id === projectId));
  await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

async function boardProject() {
  const project = await store.createProject({ name: `Undrawn ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  await store.addStoryboardPanel(project.id, { beat: "one", sketchPrompt: "an empty platform at dawn", sceneNumber: 1 });
  await store.addStoryboardPanel(project.id, { beat: "two", sketchPrompt: "a tiled underpass", sceneNumber: 1 });
  return project;
}

test("approval is refused while any panel has no sketch, and names the panel", async () => {
  const project = await boardProject();
  await assert.rejects(() => store.setStoryboardBoardApproval(project.id, true), (error) => {
    assert.ok(error instanceof store.StoryboardBoardConflictError, "refused as a board conflict (the route answers 409)");
    assert.match(error.message, /2 of 2 panels are not drawn yet: #1 one, #2 two\. Every panel is sketched before the board is approved/);
    return true;
  });
  assert.equal((await store.getProject(project.id)).storyboardBoard.approval ?? null, null, "nothing was approved");

  await drawEveryPanel(DB_FILE, project.id, { except: 1 });
  await assert.rejects(() => store.setStoryboardBoardApproval(project.id, true), /1 of 2 panels is not drawn yet: #2 two\./);

  await drawEveryPanel(DB_FILE, project.id);
  await store.setStoryboardBoardApproval(project.id, true);
  assert.ok((await store.getProject(project.id)).storyboardBoard.approval, "every panel drawn: approved");
});

test("a panel whose sketch is still drawing holds the approval too", async () => {
  const project = await boardProject();
  await drawEveryPanel(DB_FILE, project.id);
  await patchStored(project.id, (p) => { p.storyboardBoard.panels[0].artRunId = randomUUID(); });
  await assert.rejects(() => store.setStoryboardBoardApproval(project.id, true), /1 of 2 panels is still being drawn: #1 one\./);
});

test("withdrawing an approval is never held by the drawings", async () => {
  const project = await boardProject();
  await store.setStoryboardBoardApproval(project.id, false);
});

test("the build refuses an undrawn board even under an approval recorded before the rule", async () => {
  const project = await boardProject();
  await drawEveryPanel(DB_FILE, project.id);
  await store.setStoryboardBoardApproval(project.id, true);
  /* An approval from before every panel had to be drawn, on a board whose second panel has no sketch. */
  await patchStored(project.id, (p) => { p.storyboardBoard.panels[1].art = null; });
  const outcome = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(outcome.outcome, "undrawn");
  const response = await buildRoute.POST(new Request("http://sandbox/build", { method: "POST" }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /1 of 2 panels is not drawn yet: #2 two\. Every panel is sketched before the board is built/);
  assert.equal((await store.getProject(project.id)).shots.length, 0, "no Shot was built");
});

test("the rule: no art, or art still drawing, is undrawn; a drawn sketch is not", () => {
  const art = { ref: { filename: "a.png", subfolder: "", type: "output" } };
  const panels = [
    { id: "a", order: 0, beat: "A", art: null, artRunId: null },
    { id: "b", order: 1, beat: "B", art, artRunId: "run" },
    { id: "c", order: 2, beat: "C", art, artRunId: null },
  ];
  assert.deepEqual(storyboardUndrawnPanels(panels).map((panel) => panel.id), ["a", "b"]);
  assert.match(storyboardUndrawnRefusal(panels, "approved"), /^2 of 3 panels are not drawn yet \(1 drawing now\): #1 A, #2 B\./);
  assert.equal(storyboardUndrawnRefusal([panels[2]], "approved"), null);
});

test("the Film card asks for the sketches before it offers Approve or Build", () => {
  const APPROVE = { id: "approve", label: "Approve the board", ask: "Approve it", stage: "board" };
  const stages = [];
  const card = (board) => filmNextStep({ stages, question: null, tab: "board", later: APPROVE, board });
  const sketch = card({ approved: false, panels: 25, unbuilt: 25, undrawn: 25, drawing: 0 });
  assert.equal(sketch.title, "Sketch the 25 panels");
  assert.deepEqual(sketch.primary, { label: "Draw 25 sketches · GPU", action: { kind: "board", verb: "sketch" } });
  const some = card({ approved: false, panels: 25, unbuilt: 25, undrawn: 4, drawing: 0 });
  assert.equal(some.title, "Sketch the remaining 4 panels");
  const drawing = card({ approved: false, panels: 25, unbuilt: 25, undrawn: 3, drawing: 1 });
  assert.equal(drawing.primary, null, "no second pass while one is drawing");
  /* An approval from before the rule, with shots left to build, still asks for the drawings rather than the build. */
  assert.equal(card({ approved: true, panels: 25, unbuilt: 25, undrawn: 2, drawing: 0 }).primary.action.verb, "sketch");
  assert.equal(card({ approved: false, panels: 25, unbuilt: 25, undrawn: 0, drawing: 0 }).primary.action.verb, "approve");
  /* Built already: the drawings no longer hold anything on the card. */
  assert.notEqual(card({ approved: true, panels: 25, unbuilt: 0, undrawn: 25, drawing: 0 })?.primary?.action?.verb, "sketch");

  const art = { ref: { filename: "a.png", subfolder: "", type: "output" } };
  const project = { shots: [], storyboardBoard: { panels: [
    { id: "a", order: 0, beat: "A", art: null, artRunId: null },
    { id: "b", order: 1, beat: "B", art, artRunId: "run" },
    { id: "c", order: 2, beat: "C", art, artRunId: null },
  ] } };
  assert.deepEqual(filmBoardBuildState(project, null), { approved: false, panels: 3, unbuilt: 3, undrawn: 2, drawing: 1 });
});
