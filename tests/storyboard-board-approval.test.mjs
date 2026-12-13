import { randomUUID } from "node:crypto";
import { register } from "node:module";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

/**
 * BOARD APPROVAL IS BOUND TO CONTENT (#175; design §10.4, rules A1/A2/A7, T1/T3/T3b/P2).
 *
 * The defect: `setStoryboardBoardApproval` stamped `approvedAt` and nothing
 * ever cleared it. `e20174a7` was approved seven hours before any of its 42
 * panels existed, lost scenes 3 and 4, held 208.75 s against a 214.75 s song,
 * and still read approved and buildable.
 *
 * Everything here runs against the REAL store in a sandbox, through the real
 * mutators and the real route handler, because the guard under test lives in
 * the store's one write path and a unit test of a helper could not see a
 * mutator that bypassed it.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-approval-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });
/* The route imports `next/server`, which resolves only with its extension under plain Node. */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const store = await import("@/lib/projects/store");
const build = await import("@/lib/projects/storyboard-build-server");
const approval = await import("@/lib/projects/board-approval");
const lint = await import("@/lib/projects/board-lint");
const contract = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const route = await import("@/app/api/projects/[projectId]/storyboard-board/route");
const buildRoute = await import("@/app/api/projects/[projectId]/storyboard-board/build/route");
const oneShotRoute = await import("@/app/api/projects/[projectId]/one-shot/route");
const characters = await import("@/lib/projects/character-store");
const { drawEveryPanel } = await import("./board-drawn-fixture.mjs");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const DB_FILE = path.join(dataDir, "db.json");

/*
 * FIXTURE WRITES, bypassing the store on purpose, for the two states no store
 * writer can produce any more: a LEGACY approval (approvedAt with no record)
 * and a song swapped UNDER a current approval. Both exist on disk today or can
 * after a deploy, so the readers must be tested against them.
 */
async function patchStored(projectId, mutate) {
  const db = JSON.parse(await fs.readFile(DB_FILE, "utf8"));
  const project = db.projects.find((p) => p.id === projectId);
  mutate(project);
  await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

function song(durationSeconds, filename = "song-a.mp3") {
  return {
    ref: { filename, subfolder: "songs/x", type: "output" },
    name: filename,
    durationSeconds,
    source: "upload",
    attachedAt: "2026-09-24T00:00:00.000Z",
  };
}

async function boardProject(panels) {
  const project = await store.createProject({ name: `Approval ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  for (const panel of panels) await store.addStoryboardPanel(project.id, panel);
  /* Drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(DB_FILE, project.id);
  return project;
}

const TWO_PANELS = [
  { beat: "one", sketchPrompt: "an empty platform at dawn", sceneNumber: 1 },
  { beat: "two", sketchPrompt: "a tiled underpass", sceneNumber: 2 },
];

async function approvedBoard(panels = TWO_PANELS) {
  const project = await boardProject(panels);
  await store.setStoryboardBoardApproval(project.id, true);
  const stored = await store.getProject(project.id);
  assert.ok(stored.storyboardBoard.approvedAt, "fixture: approved");
  assert.ok(stored.storyboardBoard.approval, "fixture: a new approval writes a record");
  return stored;
}

async function isApproved(projectId) {
  const project = await store.getProject(projectId);
  const board = project.storyboardBoard;
  const state = approval.storyboardApprovalState(project);
  /* The central reset clears BOTH fields together; one without the other is a defect. */
  if (!state.approved) assert.ok(!board.approval || state.stale, "a cleared approval clears its record");
  return state.approved;
}

function patchRequest(body) {
  return new Request("http://sandbox/api/projects/x/storyboard-board", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function ctx(projectId) {
  return { params: Promise.resolve({ projectId }) };
}

/* The review the build panel shows, read through its own route: what an approval of it must name (P0 #5). */
async function shownReview(projectId) {
  const response = await buildRoute.GET(new Request("http://sandbox/build"), ctx(projectId));
  assert.equal(response.status, 200);
  const { review } = await response.json();
  assert.match(review.contentSha256, /^[a-f0-9]{64}$/);
  assert.match(review.findingsSha256, /^[a-f0-9]{64}$/);
  return review;
}

async function reviewed(projectId, body) {
  const review = await shownReview(projectId);
  return { ...body, expectedContentSha256: review.contentSha256, expectedFindingsSha256: review.findingsSha256 };
}

/* ------------------------------------------------------------------------ *
 * A1: any content edit clears the approval, through every kind of writer.
 * ------------------------------------------------------------------------ */

const CONTENT_EDITS = [
  ["a panel's sketch words", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, { sketchPrompt: "a flooded platform" })],
  ["a panel's hold", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, { holdSeconds: 3.5 })],
  ["a panel marked as nobody", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, { castExcluded: true })],
  ["the style contract", async (p) => store.updateStoryboardBoardStyleContract(p.id, { world: "a drowned city" })],
  ["a scene setting", async (p) => store.setStoryboardSceneSetting(p.id, 1, "a flooded rail yard")],
  ["the panel order", async (p, b) => store.reorderStoryboardPanels(p.id, [b.panels[1].id, b.panels[0].id])],
  ["an added panel", async (p) => store.addStoryboardPanel(p.id, { beat: "three", sketchPrompt: "a stairwell", sceneNumber: 2 })],
  ["a deleted panel", async (p, b) => store.deleteStoryboardPanel(p.id, b.panels[1].id)],
  ["the attached song", async (p) => store.setProjectSong(p.id, song(12))],
  /*
   * The next six are read by the BUILD but not by the sketch source sha, so
   * they are hashed explicitly and each needs its own case: without one,
   * deleting its line from the content sha stays green.
   */
  ["a panel's beat (it casts anyone it names)", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, { beat: "Quill on the platform" })],
  ["a panel's red arrows", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, {
    subjectArrows: [{ id: "a1", from: { x: 0.1, y: 0.5 }, to: { x: 0.9, y: 0.5 }, note: "" }],
  })],
  ["a panel's motion line", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, { motion: "He turns to the window." })],
  ["a panel's camera move", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, { camera: "tilt-up" })],
  ["a panel's camera destination", async (p, b) => {
    await store.setStoryboardBoardApproval(p.id, false);
    await store.updateStoryboardPanel(p.id, b.panels[0].id, { camera: "tilt-up" });
    await store.setStoryboardBoardApproval(p.id, true);
    return store.updateStoryboardPanel(p.id, b.panels[0].id, { cameraDestination: "the concrete ceiling and the lamps burning above" });
  }],
  ["a panel's seed", async (p, b) => store.updateStoryboardPanel(p.id, b.panels[0].id, { seed: 424242 })],
  ["a scene's cast", async (p) => {
    const character = await characters.createCharacter({ name: "Castable", description: "a person" });
    return store.setStoryboardSceneCast(p.id, 1, [character.id]);
  }],
];

for (const [what, edit] of CONTENT_EDITS) {
  test(`an approval is cleared by an edit to ${what}, and the build then refuses`, async () => {
    const project = await approvedBoard();
    assert.equal(await isApproved(project.id), true);
    await edit(project, project.storyboardBoard);
    const board = (await store.getProject(project.id)).storyboardBoard;
    assert.equal(board.approvedAt, null, `${what} must clear approvedAt`);
    assert.equal(board.approval, null, `${what} must clear the approval record`);
    assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "not-approved");
  });
}

test("a render-state write (a sketch settling) does NOT clear the approval", async () => {
  const project = await approvedBoard();
  const panel = project.storyboardBoard.panels[0];
  const sha = contract.storyboardPanelSketchSourceSha256Now({
    project, projectNobody: false, board: project.storyboardBoard, panel, referenceCast: null,
  });
  assert.equal((await store.claimStoryboardPanelRender(project.id, panel.id, "run-1", sha)).outcome, "claimed");
  const adopted = await store.adoptStoryboardPanelRender(project.id, panel.id, "run-1", sha, {
    ref: { filename: "panel.png", subfolder: "storyboard", type: "output" }, width: 640, height: 360,
  });
  assert.equal(adopted.outcome, "adopted");
  const after = (await store.getProject(project.id)).storyboardBoard;
  assert.ok(after.panels[0].art, "fixture: the art settled");
  assert.equal(await isApproved(project.id), true, "finishing a sketch must not withdraw the board's approval");
  assert.equal(after.approval.contentSha256, project.storyboardBoard.approval.contentSha256);
});

test("the board's title is not content and does not clear the approval", async () => {
  /* Not a beat: a beat casts whoever it names, so it is content (see CONTENT_EDITS). */
  const project = await approvedBoard();
  await store.updateStoryboardBoardTitle(project.id, "A renamed board");
  assert.equal(await isApproved(project.id), true);
});

test("the reset's fast path notices a raster changed in place under an unchanged board", async () => {
  /*
   * No store writer can change an existing project's raster today (only 16:9 is
   * offered), so this drives the reset's own decision directly: `updateProject`
   * assigns project fields IN PLACE, so the board reference alone cannot show a
   * raster change, and the panels' sketch sources are drawn at that raster.
   */
  for (const legacy of [false, true]) {
    const project = legacy ? await boardProject(TWO_PANELS) : await approvedBoard();
    if (legacy) await patchStored(project.id, (p) => { p.storyboardBoard.approvedAt = "2026-09-20T00:00:00.000Z"; });
    const read = await store.getProject(project.id);
    const baseline = approval.storyboardApprovalBaseline(read);
    assert.equal(approval.storyboardApprovalAfterWrite(read, baseline), "keep", "fixture: nothing moved");
    read.width = 1080;
    read.height = 1920;
    assert.equal(approval.storyboardApprovalAfterWrite(read, baseline), "clear", `${legacy ? "legacy" : "new-style"}: a raster change is content`);
  }
});

test("turning the piece into one with nobody in it clears the approval of a board whose panels have a shot size", async () => {
  /* The project's cast policy reaches every panel's sketch through the `nobody` flag the reset tracks. */
  const project = await approvedBoard([
    { beat: "one", sketchPrompt: "a figure on an empty platform", sceneNumber: 1, shotSize: "medium" },
  ]);
  assert.equal(await isApproved(project.id), true);
  await store.updateProject(project.id, { castPolicy: "none" });
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(board.approvedAt, null);
  assert.equal(board.approval, null);
});

test("the approval feeds no panel source sha and moves no panel", async () => {
  const project = await boardProject(TWO_PANELS);
  const before = await store.getProject(project.id);
  const shaOf = (p) => contract.storyboardPanelSketchSourceSha256Now({
    project: p, projectNobody: false, board: p.storyboardBoard, panel: p.storyboardBoard.panels[0], referenceCast: null,
  });
  await store.setStoryboardBoardApproval(project.id, true);
  const approvedProject = await store.getProject(project.id);
  assert.equal(shaOf(approvedProject), shaOf(before), "a panel's sketch CAS must not see the approval");
  assert.deepEqual(approvedProject.storyboardBoard.panels, before.storyboardBoard.panels);
});

/* ------------------------------------------------------------------------ *
 * A7: legacy approvals stay valid until the first content edit.
 * ------------------------------------------------------------------------ */

test("a legacy approvedAt-only board stays approved until its first content edit, then is cleared", async () => {
  const project = await boardProject(TWO_PANELS);
  await patchStored(project.id, (p) => { p.storyboardBoard.approvedAt = "2026-09-20T00:00:00.000Z"; });

  const state = approval.storyboardApprovalState(await store.getProject(project.id));
  assert.deepEqual([state.approved, state.legacy], [true, true], "grandfathered");
  /* A write elsewhere in the project that moves no board content keeps it. */
  await store.updateStoryboardBoardTitle(project.id, "Renamed");
  assert.equal(await isApproved(project.id), true);
  assert.equal((await store.getProject(project.id)).storyboardBoard.approvedAt, "2026-09-20T00:00:00.000Z", "reads and non-content writes never rewrite it");

  const board = (await store.getProject(project.id)).storyboardBoard;
  await store.updateStoryboardPanel(project.id, board.panels[0].id, { sketchPrompt: "something else" });
  const cleared = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(cleared.approvedAt, null, "the first content edit clears a legacy approval");
});

test("a new approval with the song swapped underneath is NOT approved at build", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform", holdSeconds: 10 }]);
  await store.setProjectSong(project.id, song(10));
  await store.setStoryboardBoardApproval(project.id, true);
  assert.equal(await isApproved(project.id), true);

  /* Bypassing every store writer: only the build's own check can see this. */
  await patchStored(project.id, (p) => { p.song = song(10, "song-b.mp3"); });
  const state = approval.storyboardApprovalState(await store.getProject(project.id));
  assert.deepEqual([state.approved, state.stale], [false, true]);
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "not-approved");
  const preview = await build.previewStoryboardBuild(project.id);
  assert.equal(preview.approved, false, "the preview must not say approved either");
});

/* ------------------------------------------------------------------------ *
 * The rules, on the numbers that failed.
 * ------------------------------------------------------------------------ */

function panelsOf(specs) {
  return specs.map((spec, index) => ({
    id: `p${index + 1}`, order: index, sceneNumber: 1, sketchPrompt: "an empty road", ...spec,
  }));
}

test("T1 names the missing scenes on an e20174a7-shaped board", () => {
  const board = { panels: panelsOf([1, 2, 5, 6, 7, 8, 9].map((sceneNumber) => ({ sceneNumber }))), casting: [] };
  const findings = lint.lintStoryboardBoard({ board, songDurationSeconds: null, fps: 24 });
  const t1 = findings.find((f) => f.code === "T1");
  assert.ok(t1, "gaps must be found");
  assert.equal(t1.severity, "block");
  assert.match(t1.message, /Scenes 3 and 4 have no panels/);
});

test("T3 blocks 208.75 s of holds against a 214.75 s song and names both totals", () => {
  const holds = [...Array(41).fill(5), 3.75];
  assert.equal(holds.reduce((a, b) => a + b, 0), 208.75, "fixture");
  const board = { panels: panelsOf(holds.map((holdSeconds) => ({ holdSeconds }))), casting: [] };
  const t3 = lint.lintStoryboardBoard({ board, songDurationSeconds: 214.75, fps: 24 }).find((f) => f.code === "T3");
  assert.ok(t3);
  assert.equal(t3.severity, "block");
  assert.match(t3.message, /208\.75 s/);
  assert.match(t3.message, /214\.75 s/);
  assert.deepEqual(
    lint.lintStoryboardBoard({ board, songDurationSeconds: null, fps: 24 }).filter((f) => f.code.startsWith("T")),
    [],
    "no song, no timing rule",
  );
});

test("T3 passes within half a frame while T3b REPORTS the quarter-second holds the build uses", () => {
  /* decdcc9d's shape: stored holds meet the song, the build's rounding does not. */
  const board = { panels: panelsOf([3.335, 3.335, 3.335].map((holdSeconds) => ({ holdSeconds }))), casting: [] };
  const findings = lint.lintStoryboardBoard({ board, songDurationSeconds: 10, fps: 24 });
  assert.equal(findings.some((f) => f.code === "T3"), false, "10.005 s is inside half a frame of 10 s");
  const t3b = findings.find((f) => f.code === "T3b");
  assert.ok(t3b);
  assert.equal(t3b.severity, "report");
  assert.equal(t3b.observed, "9.75 s");
});

test("T3 holds to exactly half a frame: just inside passes, just outside blocks", () => {
  /* At 24 fps half a frame is 0.02083 s. */
  const at = (holds) => lint.lintStoryboardBoard({
    board: { panels: panelsOf(holds.map((holdSeconds) => ({ holdSeconds }))), casting: [] },
    songDurationSeconds: 10,
    fps: 24,
  }).some((f) => f.code === "T3");
  assert.equal(at([5, 5.015]), false, "0.015 s over is inside half a frame");
  assert.equal(at([5, 4.985]), false, "0.015 s short is inside half a frame");
  assert.equal(at([5, 5.03]), true, "0.03 s over is outside half a frame");
  assert.equal(at([5, 4.97]), true, "0.03 s short is outside half a frame");
});

test("P2 blocks a castExcluded panel whose words name an official cast member", () => {
  const casting = [
    { id: "c1", kind: "character", name: "Zero", status: "kept", officialId: "char-zero" },
    { id: "c2", kind: "character", name: "Bandwidth", status: "proposed", officialId: null },
    { id: "c3", kind: "place", name: "Signal Room", status: "kept", officialId: "place-1" },
  ];
  const board = {
    panels: panelsOf([
      { sketchPrompt: "Zero's silhouette against the window", castExcluded: true },
      { sketchPrompt: "zero visibility fog", castExcluded: undefined },
      { sketchPrompt: "Bandwidth's jacket on a chair in the Signal Room", castExcluded: true },
      { sketchPrompt: "the zeroth hour", castExcluded: true },
    ]),
    casting,
  };
  const p2 = lint.lintStoryboardBoard({ board, songDurationSeconds: null, fps: 24 }).filter((f) => f.code === "P2");
  assert.deepEqual(p2.map((f) => f.scope.id), ["p1"], "only an OFFICIAL cast name, as a whole word, on a castExcluded panel");
  assert.match(p2[0].message, /Panel 1/);
  assert.match(p2[0].message, /Zero/);
});

/* ------------------------------------------------------------------------ *
 * A2: approval refuses open BLOCKs; a person may acknowledge with a note.
 * ------------------------------------------------------------------------ */

test("approval is refused with 409 listing the open BLOCKs", async () => {
  const project = await boardProject([
    { beat: "one", sketchPrompt: "a platform", sceneNumber: 1 },
    { beat: "three", sketchPrompt: "a tunnel", sceneNumber: 3 },
  ]);
  const response = await route.PATCH(patchRequest(await reviewed(project.id, { approval: true })), ctx(project.id));
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.deepEqual(body.openBlocks.map((f) => f.code), ["T1"]);
  assert.match(body.error, /Scene 2 has no panels/);
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.ok(!board.approvedAt && !board.approval, "a refusal writes nothing");
});

test("approval is accepted with acknowledgements recorded, each with its note", async () => {
  const project = await boardProject([
    { beat: "one", sketchPrompt: "a platform", sceneNumber: 1 },
    { beat: "three", sketchPrompt: "a tunnel", sceneNumber: 3 },
  ]);
  const empty = await route.PATCH(
    patchRequest(await reviewed(project.id, { approval: true, acknowledge: [{ code: "T1", panelId: null, note: "  " }] })),
    ctx(project.id),
  );
  assert.equal(empty.status, 400, "an acknowledgement needs a note");

  const response = await route.PATCH(
    patchRequest(await reviewed(project.id, { approval: true, acknowledge: [{ code: "T1", panelId: null, note: "Scene 2 is the silence." }] })),
    ctx(project.id),
  );
  assert.equal(response.status, 200);
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(board.approval.by, "artist");
  assert.deepEqual(board.approval.acknowledged, [
    { code: "T1", panelId: null, note: "Scene 2 is the silence.", observed: "scenes 1, 3", by: "artist" },
  ]);
  assert.match(board.approval.findingsSnapshotSha256, /^[a-f0-9]{64}$/);
  assert.equal(board.approval.contentSha256, approval.storyboardBoardContentSha256(await store.getProject(project.id)));
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "built", "an acknowledged BLOCK does not refuse the build");
});

/* ------------------------------------------------------------------------ *
 * P0 #5 (2026-11-27): the build panel's approval binds the preview it shows.
 * ------------------------------------------------------------------------ */

/*
 * Break-tested 2026-11-27, each on the Spark: deleting the route's `review-required` refusal fails the first test
 * (the unbound approval is answered 200 and recorded), and dropping `...(review ?? {})` from the store call fails the
 * second (the moved board's approval is answered 200 and recorded).
 */
test("an approval that names no board review is refused 428 and approves nothing; withdrawing needs none", async () => {
  const project = await boardProject(TWO_PANELS);
  const review = await shownReview(project.id);
  for (const body of [
    { approval: true },
    { approval: true, expectedContentSha256: review.contentSha256 },
    { approval: true, expectedFindingsSha256: review.findingsSha256 },
    { approval: true, expectedContentSha256: review.contentSha256.toUpperCase(), expectedFindingsSha256: review.findingsSha256 },
    { approval: true, expectedContentSha256: 42, expectedFindingsSha256: review.findingsSha256 },
  ]) {
    const response = await route.PATCH(patchRequest(body), ctx(project.id));
    assert.equal(response.status, 428, JSON.stringify(body));
    const answer = await response.json();
    assert.equal(answer.code, "review-required");
    assert.match(answer.error, /names no board review, so nothing was approved/);
    const board = (await store.getProject(project.id)).storyboardBoard;
    assert.ok(!board.approvedAt && !board.approval, "a legacy caller's approval writes nothing");
  }
  const approved = await route.PATCH(patchRequest(await reviewed(project.id, { approval: true })), ctx(project.id));
  assert.equal(approved.status, 200, "the exact review shown approves");
  assert.equal(await isApproved(project.id), true);
  const withdrawn = await route.PATCH(patchRequest({ approval: false }), ctx(project.id));
  assert.equal(withdrawn.status, 200, "withdrawing grants nothing and names no review");
  assert.equal(await isApproved(project.id), false);
});

test("an approval of a review the board has moved past is refused 409 and approves nothing; the current review approves, bound to it", async () => {
  const project = await boardProject(TWO_PANELS);
  const shown = await shownReview(project.id);
  const board = (await store.getProject(project.id)).storyboardBoard;
  await store.updateStoryboardPanel(project.id, board.panels[0].id, { sketchPrompt: "a flooded platform" });
  const stale = await route.PATCH(patchRequest({ approval: true, expectedContentSha256: shown.contentSha256, expectedFindingsSha256: shown.findingsSha256 }), ctx(project.id));
  assert.equal(stale.status, 409);
  const answer = await stale.json();
  assert.equal(answer.code, "stale-review");
  assert.match(answer.error, /The board changed after its displayed review\..*Nothing was approved\./);
  const after = (await store.getProject(project.id)).storyboardBoard;
  assert.ok(!after.approvedAt && !after.approval, "a stale review writes nothing");

  const current = await shownReview(project.id);
  assert.notEqual(current.contentSha256, shown.contentSha256, "fixture: the edit moved the content");
  const forgedFindings = await route.PATCH(patchRequest({ approval: true, expectedContentSha256: current.contentSha256, expectedFindingsSha256: "f".repeat(64) }), ctx(project.id));
  assert.equal(forgedFindings.status, 409, "findings other than those shown are refused too");
  assert.match((await forgedFindings.json()).error, /findings changed after review/);
  assert.equal(await isApproved(project.id), false);

  const approved = await route.PATCH(patchRequest({ approval: true, expectedContentSha256: current.contentSha256, expectedFindingsSha256: current.findingsSha256 }), ctx(project.id));
  assert.equal(approved.status, 200);
  const record = (await store.getProject(project.id)).storyboardBoard.approval;
  assert.deepEqual([record.by, record.contentSha256, record.findingsSnapshotSha256], ["artist", current.contentSha256, current.findingsSha256],
    "the record binds exactly the review the press named");
});

/*
 * ONLY THE ARTIST APPROVES (2026-11-23). The one-shot lane approved boards as
 * "autopilot" with nobody reading them; it is retired (its route answers 410)
 * and the store's writer option is narrowed to "artist". The narrowing is a
 * RUNTIME refusal too, because an untyped caller reaches the store: without it
 * the clean board below is approved and recorded `by: "autopilot"`. Break-tested
 * 2026-11-23: deleting the refusal and writing `options.by ?? "artist"` again
 * fails this test ("Missing expected rejection"). An autopilot approval already
 * on disk is history and must keep reading as what it is.
 */
test("only the artist approves a board: an autopilot approval is refused whole and writes nothing", async () => {
  const gapped = [
    { beat: "one", sketchPrompt: "a platform", sceneNumber: 1 },
    { beat: "three", sketchPrompt: "a tunnel", sceneNumber: 3 },
  ];
  for (const [panels, options] of [
    [TWO_PANELS, { by: "autopilot" }],
    [gapped, { by: "autopilot", acknowledge: [{ code: "T1", panelId: null, note: "x" }] }],
    [TWO_PANELS, { by: "director" }],
  ]) {
    const project = await boardProject(panels);
    const before = await fs.readFile(DB_FILE, "utf8");
    await assert.rejects(
      store.setStoryboardBoardApproval(project.id, true, options),
      (error) => error instanceof store.StoryboardApprovalAuthorityError && /Only the artist approves a board/.test(error.message),
      JSON.stringify(options),
    );
    assert.equal(await fs.readFile(DB_FILE, "utf8"), before, `nothing was written for ${JSON.stringify(options)}`);
    const board = (await store.getProject(project.id)).storyboardBoard;
    assert.ok(!board.approvedAt && !board.approval, "nothing was approved");
  }
  /* The artist's approval is unchanged: named or by default, it records "artist". */
  for (const options of [{}, { by: "artist" }]) {
    const project = await boardProject(TWO_PANELS);
    await store.setStoryboardBoardApproval(project.id, true, options);
    assert.equal((await store.getProject(project.id)).storyboardBoard.approval.by, "artist");
  }
});

test("an autopilot approval already on disk still reads as approved and as the one-shot run's, and is never rewritten", async () => {
  const project = await approvedBoard();
  await patchStored(project.id, (p) => { p.storyboardBoard.approval = { ...p.storyboardBoard.approval, by: "autopilot" }; });
  const stored = await store.getProject(project.id);
  const state = approval.storyboardApprovalState(stored);
  assert.equal(state.approved, true, "the record still binds the content it approved");
  assert.equal(state.by, "autopilot", "and still says who gave it");
  assert.equal((await build.previewStoryboardBuild(project.id)).approved, true);
  assert.equal((await store.getProject(project.id)).storyboardBoard.approval.by, "autopilot", "reading rewrote nothing");
});

/* ------------------------------------------------------------------------ *
 * The legacy nuance at build: shape still refuses, words are reported.
 * ------------------------------------------------------------------------ */

test("a legacy board with a scene gap is refused at build by T1", async () => {
  const project = await boardProject([
    { beat: "one", sketchPrompt: "a platform", sceneNumber: 1 },
    { beat: "three", sketchPrompt: "a tunnel", sceneNumber: 3 },
  ]);
  await patchStored(project.id, (p) => { p.storyboardBoard.approvedAt = "2026-09-23T04:49:00.000Z"; });
  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(result.outcome, "blocked");
  assert.deepEqual(result.refusals.map((f) => f.code), ["T1"]);
  assert.equal((await store.getProject(project.id)).shots.length, 0, "a refusal writes nothing");
});

test("a legacy board whose only BLOCK is P2 still builds, and reports P2", async () => {
  const project = await boardProject([
    { beat: "one", sketchPrompt: "a platform", sceneNumber: 1 },
    { beat: "two", sketchPrompt: "Zero's silhouette on the wall", sceneNumber: 1 },
  ]);
  await patchStored(project.id, (p) => {
    p.storyboardBoard.panels[1].castExcluded = true;
    p.storyboardBoard.casting = [{
      id: "c1", kind: "character", name: "Zero", role: "", description: "", picture: "", status: "kept",
      proofConceptId: null, officialId: "char-zero", createdAt: "", updatedAt: "",
    }];
    p.storyboardBoard.approvedAt = "2026-09-20T00:00:00.000Z";
  });
  const preview = await build.previewStoryboardBuild(project.id);
  /* W22 also notes the name (a report, design §8.1); P2 is the only BLOCK. */
  const blocks = (findings) => findings.filter((f) => f.severity === "block").map((f) => f.code);
  assert.deepEqual(blocks(preview.findings), ["P2"]);
  assert.deepEqual(preview.buildRefusals, []);
  const result = await build.buildProjectFromStoryboardBoard(project.id);
  assert.equal(result.outcome, "built");
  assert.deepEqual(blocks(result.findings), ["P2"], "reported, not refused");
});

test("an empty legacy-approved board keeps its plain empty-board refusal, not a timing finding", async () => {
  const project = await store.createProject({ name: `Approval ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "An empty board");
  await store.setProjectSong(project.id, song(10));
  await patchStored(project.id, (p) => { p.storyboardBoard.approvedAt = "2026-09-20T00:00:00.000Z"; });
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "empty-board");
});

test("an acknowledgement answers the finding the artist read, not a wider one on the same panel later", async () => {
  /* Casting cards are not content, so making a second card official does not clear the approval. */
  const card = (id, name, officialId) => ({
    id, kind: "character", name, role: "", description: "", picture: "", status: "kept",
    proofConceptId: null, officialId, createdAt: "", updatedAt: "",
  });
  const project = await boardProject([
    { beat: "one", sketchPrompt: "a platform", sceneNumber: 1 },
    { beat: "two", sketchPrompt: "Zero's jacket and Bandwidth's scarf on a chair", sceneNumber: 1 },
  ]);
  await patchStored(project.id, (p) => {
    p.storyboardBoard.panels[1].castExcluded = true;
    p.storyboardBoard.casting = [card("c1", "Zero", "char-zero"), card("c2", "Bandwidth", null)];
  });
  const panelId = (await store.getProject(project.id)).storyboardBoard.panels[1].id;
  const response = await route.PATCH(
    patchRequest(await reviewed(project.id, { approval: true, acknowledge: [{ code: "P2", panelId, note: "Zero's jacket is meant." }] })),
    ctx(project.id),
  );
  assert.equal(response.status, 200);
  const recorded = (await store.getProject(project.id)).storyboardBoard.approval.acknowledged;
  assert.equal(recorded[0].observed, "Zero", "the acknowledgement records what it answered");
  assert.deepEqual((await build.previewStoryboardBuild(project.id)).buildRefusals, []);

  await patchStored(project.id, (p) => { p.storyboardBoard.casting[1].officialId = "char-bandwidth"; });
  assert.equal(await isApproved(project.id), true, "fixture: casting is not approval content");
  const preview = await build.previewStoryboardBuild(project.id);
  assert.deepEqual(preview.buildRefusals.map((f) => [f.code, f.observed]), [["P2", "Zero, Bandwidth"]],
    "a note about Zero must not answer a finding that now names Bandwidth");
  assert.equal((await build.buildProjectFromStoryboardBoard(project.id)).outcome, "blocked");
});

/* ------------------------------------------------------------------------ *
 * The routes that carry these outcomes to a producer.
 * ------------------------------------------------------------------------ */

function postRequest(url) {
  return new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

async function legacyGappedBoard() {
  const project = await boardProject([
    { beat: "one", sketchPrompt: "a platform", sceneNumber: 1 },
    { beat: "three", sketchPrompt: "a tunnel", sceneNumber: 3 },
  ]);
  await patchStored(project.id, (p) => { p.storyboardBoard.approvedAt = "2026-09-23T04:49:00.000Z"; });
  return project;
}

test("the build route answers a legacy board with a scene gap with 409 naming T1", async () => {
  const project = await legacyGappedBoard();
  const response = await buildRoute.POST(postRequest("http://sandbox/api/projects/x/storyboard-board/build"), ctx(project.id));
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.deepEqual(body.buildRefusals.map((f) => f.code), ["T1"]);
  assert.match(body.error, /Scene 2 has no panels/);
  assert.equal((await store.getProject(project.id)).shots.length, 0);
});

test("the build route says a stale approval changed, rather than asking for a first approval", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "an empty platform", holdSeconds: 10 }]);
  await store.setProjectSong(project.id, song(10));
  await store.setStoryboardBoardApproval(project.id, true);
  await patchStored(project.id, (p) => { p.song = song(10, "song-b.mp3"); });
  const response = await buildRoute.POST(postRequest("http://sandbox/api/projects/x/storyboard-board/build"), ctx(project.id));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /What was approved has changed/);
});

/*
 * THE ONE-SHOT ROUTE IS RETIRED (2026-11-23). These two cases used to prove it
 * stopped at board approval on open BLOCKs and left a person's legacy approval
 * alone. It now does neither job: it answers 410 and reads nothing, so the
 * same two boards -- an unapproved one with its directions unchosen, and a
 * legacy-approved gapped one -- must come back byte for byte as stored.
 * tests/review-bypass-routes-retired.test.mjs holds all three retired routes.
 */
test("the retired one-shot route answers 410 and leaves an unapproved board and a person's legacy approval exactly as stored", async () => {
  const open = await boardProject(TWO_PANELS);
  await patchStored(open.id, (p) => {
    p.storyboardBoard.directions = {
      options: [{ id: "d1", title: "The one" }, { id: "d2", title: "The other" }],
      chosenOptionId: null,
      createdAt: "2026-09-24T00:00:00.000Z",
    };
  });
  const legacy = await legacyGappedBoard();
  for (const project of [open, legacy]) {
    const before = await fs.readFile(DB_FILE, "utf8");
    const response = await oneShotRoute.POST(postRequest("http://sandbox/api/projects/x/one-shot"), ctx(project.id));
    assert.equal(response.status, 410);
    const body = await response.json();
    assert.equal(body.code, "retired");
    assert.match(body.error, /approve the board yourself in its build panel/);
    assert.equal(await fs.readFile(DB_FILE, "utf8"), before, "nothing was chosen, made official or approved");
  }
  assert.equal(await isApproved(open.id), false);
  assert.equal((await store.getProject(legacy.id)).storyboardBoard.approvedAt, "2026-09-23T04:49:00.000Z", "and not rewritten");
});
