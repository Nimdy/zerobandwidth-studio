/**
 * PLAN DRAFTS (spec §2.2-2.5, P2). The artist rearranges the plan on the Board's Strip and Cards; each gesture is a
 * draft operation, nothing is written until Review's accept, and the accept records the new scene timing and every
 * written shot list at once through the planning store, as accepted artist edits, then writes the board again.
 *
 * Held here, on isolated data, through the real planning route:
 *   - Review writes nothing; accept records every version or none, each moved shot keeping its id, words and seed, its
 *     panel and its sketch;
 *   - a draft made against versions that are no longer the accepted ones is refused, and nothing is written (the
 *     regression for the stale guard);
 *   - the timing rules and the dialogue's order refuse a draft before anything is written, in the artist's words;
 *   - built Shots are never moved: their panels follow their shots, and the Review says what the Shot order proposal
 *     will do; a built shot may leave the plan (P3), its panel's removal confirmed, and its Shot follows into the bin
 *     with that proposal;
 *   - Undo accept restores the earlier versions exactly, as a new accept, keeping every version;
 *   - a timing recorded before scene ids gains its scenes' ids only when a draft rewrites it;
 *   - copies, splits, merges and removals keep every line of dialogue, and a copy's id is freshly minted.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture, projectAll, store, artifacts, pure } from "./film-projection-writer-fixture.mjs";
import path from "node:path";
import { drawEveryPanel } from "./board-drawn-fixture.mjs";
import { sceneProposal } from "./film-plan-fixture.mjs";

const route = await import("@/app/api/projects/[projectId]/planning/[stage]/route");
const { registerFilmPlanStages } = await import("@/lib/projects/planning/stages/film-plan");
const off = registerFilmPlanStages(); after(off);
const build = await import("@/lib/projects/storyboard-build-server");
const { filmShotOrderDrift } = await import("@/lib/projects/film-shot-order");
const draftLib = await import("@/lib/projects/film-plan-draft");
const { storyboardPanelCurrentSourceSha256, storyboardStaleSketchPanelIds } = await import("@/lib/projects/storyboard-panel-workflow-package-server");
const { resolveFilmPanelSketch } = await import("@/lib/projects/film-board-sketch-server");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const { planningJsonValue, planningSha } = await import("@/lib/projects/planning/staleness");

const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const sha = (value) => planningSha(planningJsonValue(value));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");

async function put(projectId, body) {
  const response = await route.PUT(new Request("http://film.test/api", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ projectId, stage: "film-scenes" }) });
  return { status: response.status, body: await response.json() };
}
const accepted = (projectId, kind, key = "") => artifacts.currentAcceptedPlanningArtifact(projectId, kind, key);
function baseOf(f) {
  const scenes = accepted(f.project.id, "film.scenes");
  return { scenes: { artifactId: scenes.id, contentSha: scenes.contentSha }, shots: Object.fromEntries(units(f).flatMap((unit) => {
    const row = accepted(f.project.id, "film.shots", unit); return row ? [[unit, { artifactId: row.id, contentSha: row.contentSha }]] : [];
  })) };
}
const units = (f) => f.material.notes.scenes.map((scene) => scene.id);
const versions = (f) => artifacts.listPlanningArtifactsOfKind(f.project.id, "film.scenes").length + artifacts.listPlanningArtifactsOfKind(f.project.id, "film.shots").length;
const ids = (f, unit) => accepted(f.project.id, "film.shots", unit).content.plan.shots.map((shot) => shot.id);
const ordered = (board) => [...board.panels].sort((a, b) => a.order - b.order);
const previewOf = (f, unit) => new Map(accepted(f.project.id, "film.shots", unit).content.preview.shots.map((shot) => [shot.shotId, shot]));
const draft = (f, ops, extra = {}) => ({ structure: { base: baseOf(f), ops }, ...extra });

/**
 * A drawn panel, settled through the store's own claim and adoption, as a sketch pass would. A Film panel's sketch
 * carries its resolved facts into the claim and the adoption (`film-sketch@N`), exactly as its admission and the worker's
 * adapter hand them in.
 */
async function draw(projectId, panelId) {
  const project = await store.getProject(projectId), panel = project.storyboardBoard.panels.find((row) => row.id === panelId);
  const source = await storyboardPanelCurrentSourceSha256(project, project.storyboardBoard, panel), runId = randomUUID();
  const film = await resolveFilmPanelSketch(project, project.storyboardBoard, panel), options = film ? { film: film.facts } : {};
  assert.equal((await store.claimStoryboardPanelRender(projectId, panelId, runId, source, options)).outcome, "claimed");
  const ref = await saveOutputFile("storyboard", `panel-${runId}.png`, new Uint8Array(PNG));
  assert.equal((await store.adoptStoryboardPanelRender(projectId, panelId, runId, source, { ref, width: 1024, height: 576 }, undefined, options)).outcome, "adopted");
}
async function approve(projectId) {
  /* Drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), projectId);
  try { return await store.setStoryboardBoardApproval(projectId, true); } catch (error) {
    if (!error.openBlocks) throw error;
    return store.setStoryboardBoardApproval(projectId, true, { acknowledge: error.openBlocks.map((row) => ({ code: row.code, panelId: row.panelId ?? null, note: "Explicit artist fixture acknowledgement of this recorded finding." })) });
  }
}

/* The second story unit set up as two Director scenes, so a scene can move; the first as one. Shaped as the Director writes it. */
function nested(m) {
  const flat = sceneProposal(m), split = [[{ title: "Arrival", intention: "He arrives at the steel door.", take: [0, 1] }], [{ title: "The hall", intention: "The exchange goes on.", take: [0] }, { title: "The door", intention: "He waits by the door.", take: [1] }]];
  return { ...flat, scenes: flat.scenes.map((scene, at) => ({ sceneId: scene.sceneId, timing: scene.timing, intention: scene.intention,
    sequences: split[at].map(({ title, intention, take }) => ({ title, intention, slots: take.map((slot) => scene.slots[slot]) })) })) };
}
/* The same timing recorded before scene ids, as the owner's film stores it. */
function v1(m) {
  const plan = JSON.parse(JSON.stringify(good(pure.compileFilmScenePlan(nested(m), m))));
  for (const scene of plan.scenes) for (const row of scene.sequences ?? []) delete row.id;
  return good(pure.parseFilmScenePlanV1(plan));
}

test("a plan draft's Review writes nothing; its accept records the timing and every shot list as one artist edit, each moved shot keeping its id, words, seed, panel and sketch", async () => {
  const f = await fixture({ source: true }); await projectAll(f);
  const [, u1] = units(f), [a, b] = ids(f, u1), oldWords = previewOf(f, u1);
  const panelOf = (board, shotId) => board.panels.find((panel) => panel.film.shotId === shotId);
  const start = await store.getProject(f.project.id);
  await draw(f.project.id, panelOf(start.storyboardBoard, b).id);
  const board = (await store.getProject(f.project.id)).storyboardBoard, count = versions(f), oldRows = artifacts.listPlanningArtifactsOfKind(f.project.id, "film.shots");
  const ops = [{ op: "move-shot", shot: b, scene: `${u1}-scene-1`, index: 0 }];

  const preview = await put(f.project.id, draft(f, ops, { previewOnly: true }));
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const { review } = preview.body;
  assert.deepEqual(review.refusals, []);
  assert.equal(review.orderOnly, true);
  assert.deepEqual(review.rows.map((row) => [row.key, row.before.number, row.after.number, row.text.length]), [[f.shots[0].content.plan.shots[0].id, 1, 1, 0], [f.shots[0].content.plan.shots[1].id, 2, 2, 0], [b, 4, 3, 0], [a, 3, 4, 0]]);
  assert.ok(review.consequences.some((row) => row.kind === "sketch" && row.key === b && /moves with it, unchanged/.test(row.text)));
  assert.equal(versions(f), count, "Review writes no planning version");
  assert.deepEqual((await store.getProject(f.project.id)).storyboardBoard, board, "and no board");

  const accept = await put(f.project.id, draft(f, ops));
  assert.equal(accept.status, 200, JSON.stringify(accept.body));
  assert.equal(accept.body.projection.status, "done", JSON.stringify(accept.body.projection));
  const scenes = accepted(f.project.id, "film.scenes");
  assert.deepEqual([scenes.version, scenes.origin, scenes.passVersion, scenes.locked, scenes.metrics.structureEdit.kind], [2, "artist-edit", "artist-edit", true, "draft"]);
  assert.deepEqual(scenes.metrics.structureEdit.ops, ops, "the operations are kept with the version they made");
  assert.deepEqual(scenes.content.scenes[1].slots.map((slot) => slot.durationFrames), [303, 150]);
  assert.deepEqual([scenes.content.status, scenes.content.totalFrames], ["ready", 754]);
  assert.equal(versions(f), count + 3, "one new timing and one new list for each written unit, together");
  for (const unit of units(f)) {
    const list = accepted(f.project.id, "film.shots", unit);
    assert.deepEqual([list.version, list.origin, list.content.plan.shotIds, list.content.plan.scenePlanSha256, list.inputs["film.scenes:"]], [2, "artist-edit", "stored", sha(scenes.content), scenes.contentSha]);
    assert.equal(list.metrics.structureEdit.scenesArtifactId, scenes.id);
  }
  assert.deepEqual(ids(f, u1), [b, a], "each shot keeps its id at its new place");
  const newWords = previewOf(f, u1);
  for (const id of [a, b]) for (const field of ["sketchPrompt", "stillInstruction", "motionInstruction", "seed"]) assert.equal(newWords.get(id)[field], oldWords.get(id)[field], `${field} of a moved shot is byte for byte the same`);
  for (const row of oldRows) assert.equal(sha(artifacts.getPlanningArtifact(row.id).content), row.contentSha, "no earlier version's bytes change");

  const moved = (await store.getProject(f.project.id)).storyboardBoard;
  assert.deepEqual(ordered(moved).filter((panel) => panel.film.sceneId === u1).map((panel) => panel.film.shotId), [b, a], "the board plays the new order");
  assert.equal(panelOf(moved, b).id, panelOf(board, b).id, "a shot keeps its panel");
  assert.deepEqual(panelOf(moved, b).art, panelOf(board, b).art, "and its sketch");
  assert.deepEqual(await storyboardStaleSketchPanelIds(await store.getProject(f.project.id), moved), [], "which still matches what it was drawn from");
  assert.equal(panelOf(moved, a).id, panelOf(board, a).id);
  assert.equal((await build.previewStoryboardBuild(f.project.id)).outcome !== "invalid-film-plan", true, "the board is in the new plan's order");
});

test("a draft made against an earlier accepted plan is refused, and nothing is written", async () => {
  const f = await fixture(); await projectAll(f);
  const [, u1] = units(f), [a, b] = ids(f, u1), made = baseOf(f);
  const holds = [{ op: "set-hold", shot: a, frames: 152 }, { op: "set-hold", shot: b, frames: 301 }];
  assert.equal((await put(f.project.id, { structure: { base: made, ops: holds }, previewOnly: true })).status, 200, "the draft can be accepted against the plan it was made on");

  assert.equal((await put(f.project.id, draft(f, [{ op: "move-shot", shot: b, scene: `${u1}-scene-1`, index: 0 }]))).status, 200, "meanwhile another change is accepted");
  const count = versions(f), board = (await store.getProject(f.project.id)).storyboardBoard;
  for (const previewOnly of [true, false]) {
    const stale = await put(f.project.id, { structure: { base: made, ops: holds }, ...(previewOnly ? { previewOnly } : {}) });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, "The scene plan changed since your draft (v1 → v2). Nothing was applied.");
  }
  assert.equal(versions(f), count, "no planning version is written");
  assert.deepEqual((await store.getProject(f.project.id)).storyboardBoard, board, "and no board");

  const unitOnly = { ...baseOf(f), shots: { ...baseOf(f).shots, [u1]: made.shots[u1] } };
  const shotStale = await put(f.project.id, { structure: { base: unitOnly, ops: holds } });
  assert.equal(shotStale.status, 409);
  assert.match(shotStale.body.error, /^The shot list of part 2 of your story changed since your draft \(v1 → v2\)\. Nothing was applied\.$/);
  assert.equal(versions(f), count);
  assert.equal((await put(f.project.id, draft(f, holds))).status, 200, "redrawn against the accepted plan, the same draft accepts");
});

test("the timing rules and the dialogue's order refuse a draft before anything is written, in the artist's words", async () => {
  const f = await fixture(); await projectAll(f);
  const [u0, u1] = units(f), [c, d] = ids(f, u0), [a, b] = ids(f, u1), count = versions(f);
  const refused = async (ops, pattern) => {
    const preview = await put(f.project.id, draft(f, ops, { previewOnly: true }));
    assert.equal(preview.status, 200);
    assert.ok(preview.body.review.refusals.some((line) => pattern.test(line)), JSON.stringify(preview.body.review.refusals));
    const accept = await put(f.project.id, draft(f, ops));
    assert.equal(accept.status, 409);
    assert.match(accept.body.error, pattern);
  };
  await refused([{ op: "move-shot", shot: d, scene: `${u0}-scene-1`, index: 0 }], /A line of dialogue would be spoken out of your story's order/);
  await refused([{ op: "set-hold", shot: a, frames: 152 }], /^The film would run 0:30\.2: 0\.08 s over your 0:30\.2\./);
  await refused([{ op: "set-hold", shot: c, frames: 152 }, { op: "set-hold", shot: b, frames: 301 }], /^Part 1 of your story runs 0:12, a length your story sets; its shots now add up to 0:12\.1\./);
  await refused([{ op: "set-hold", shot: a, frames: 10 }], /A shot holds 5 s to 19 s/);
  await refused([{ op: "remove-shot", shot: a }, { op: "set-hold", shot: b, frames: 453 }], /A line of dialogue would be spoken out of your story's order, or by no shot/);
  await refused([{ op: "move-scene", scene: `${u1}-scene-1`, index: 1 }], /A scene moves only among the scenes of its part of the story/);
  assert.equal(versions(f), count, "nothing refused was written");
  assert.equal((await put(f.project.id, draft(f, [{ op: "set-hold", shot: c, frames: 145 }, { op: "set-hold", shot: d, frames: 156 }]))).status, 200,
    "holds inside a length your story sets may move while they still add up to it");
});

test("built Shots are never moved: their panels follow their shots, and the Review says what the Shot order proposal will do", async () => {
  const f = await fixture({ source: true }); await projectAll(f); await approve(f.project.id);
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const [, u1] = units(f), [a, b] = ids(f, u1), shotsBefore = structuredClone((await store.getProject(f.project.id)).shots);
  const ops = [{ op: "move-shot", shot: b, scene: `${u1}-scene-1`, index: 0 }];
  const { review } = (await put(f.project.id, draft(f, ops, { previewOnly: true }))).body;
  assert.ok(review.consequences.some((row) => row.kind === "built" && row.key === b && /the Shot order proposal will move it from 04 to 03\. Until then the refresh reports the new order and moves nothing\./.test(row.text)), JSON.stringify(review.consequences));
  assert.ok(review.consequences.some((row) => row.kind === "approval"));
  const removal = (await put(f.project.id, draft(f, [{ op: "remove-shot", shot: b }, { op: "set-hold", shot: a, frames: 453 }], { previewOnly: true }))).body.review;
  assert.deepEqual(removal.refusals, [], "a built shot may leave the plan now that the bin keeps its Shot (P3)");
  assert.ok(removal.consequences.some((row) => row.kind === "built" && row.key === b && /leaves the film for the Out of the film bin/.test(row.text)));
  assert.equal(removal.confirm.length, 1, "its panel's removal waits for the artist's confirmation");

  assert.equal((await put(f.project.id, draft(f, ops))).status, 200);
  const project = await store.getProject(f.project.id);
  assert.deepEqual(project.shots, shotsBefore, "no Shot record changes: not its place, its panel, its words or its media");
  const shotOf = (id) => project.shots.find((shot) => shot.film.shotId === id);
  const panels = ordered(project.storyboardBoard);
  assert.deepEqual(panels.filter((panel) => panel.film.sceneId === u1).map((panel) => panel.id), [shotOf(b).storyboardPanelId, shotOf(a).storyboardPanelId], "each built Shot's panel moved with its shot");
  const drift = filmShotOrderDrift(project.storyboardBoard.panels, project.shots);
  assert.deepEqual([drift.inOrder, drift.moves.map((move) => [move.shotId, move.from, move.to])], [false, [[shotOf(b).id, 4, 3], [shotOf(a).id, 3, 4]]], "the refresh reads the new order; nothing moved it");
});

test("Undo accept restores the earlier versions exactly, as a new accept, and keeps every version", async () => {
  const f = await fixture(); await projectAll(f);
  const [u0, u1] = units(f), [a, b] = ids(f, u1);
  const first = { scenes: accepted(f.project.id, "film.scenes"), shots: units(f).map((unit) => accepted(f.project.id, "film.shots", unit)) };
  const firstBoard = ordered((await store.getProject(f.project.id)).storyboardBoard).map((panel) => [panel.id, panel.film.shotId]);
  assert.equal((await put(f.project.id, { structure: { base: baseOf(f), undo: true }, previewOnly: true })).status, 409, "a timing the Director wrote has no change to undo");
  assert.equal((await put(f.project.id, draft(f, [{ op: "move-shot", shot: b, scene: `${u1}-scene-1`, index: 0 }]))).status, 200);
  const second = { scenes: accepted(f.project.id, "film.scenes"), shots: units(f).map((unit) => accepted(f.project.id, "film.shots", unit)) };

  const preview = await put(f.project.id, { structure: { base: baseOf(f), undo: true }, previewOnly: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.review.rows.filter((row) => row.before.number !== row.after.number).map((row) => [row.key, row.before.number, row.after.number]), [[a, 4, 3], [b, 3, 4]]);
  const undo = await put(f.project.id, { structure: { base: baseOf(f), undo: true } });
  assert.equal(undo.status, 200, JSON.stringify(undo.body));
  const third = accepted(f.project.id, "film.scenes");
  assert.deepEqual([third.version, third.contentSha, third.metrics.structureEdit.kind, third.metrics.structureEdit.undoes], [3, first.scenes.contentSha, "undo", second.scenes.id]);
  units(f).forEach((unit, at) => assert.equal(accepted(f.project.id, "film.shots", unit).contentSha, first.shots[at].contentSha, "the exact earlier shot list"));
  assert.deepEqual(artifacts.listPlanningArtifactVersions(f.project.id, "film.scenes", "").map((row) => [row.version, row.status]), [[3, "accepted"], [2, "superseded"], [1, "superseded"]], "no version is deleted");
  assert.deepEqual(ordered((await store.getProject(f.project.id)).storyboardBoard).map((panel) => [panel.id, panel.film.shotId]), firstBoard, "the board is back, panel for panel");

  assert.equal((await put(f.project.id, { structure: { base: baseOf(f), undo: true } })).status, 200, "an undo is itself a change that can be undone");
  assert.equal(accepted(f.project.id, "film.scenes").contentSha, second.scenes.contentSha);
  assert.equal(accepted(f.project.id, "film.shots", u0).contentSha, second.shots[0].contentSha);
});

test("a timing recorded before scene ids gains its scenes' ids only when a draft rewrites it, and a scene moves within its part of the story", async () => {
  const f = await fixture({ scenes: v1 }); await projectAll(f);
  const [u0, u1] = units(f), old = accepted(f.project.id, "film.scenes"), oldBytes = old.contentSha;
  assert.equal(old.content.scenes.flatMap((scene) => scene.sequences).some((row) => Object.hasOwn(row, "id")), false);
  const ops = [{ op: "move-scene", scene: `${u1}-scene-2`, index: 0 }];
  const { review } = (await put(f.project.id, draft(f, ops, { previewOnly: true }))).body;
  assert.deepEqual(review.refusals, []);
  assert.deepEqual(review.scenes.filter((row) => row.numberBefore !== row.numberAfter).map((row) => [row.id, row.numberBefore, row.numberAfter]), [[`${u1}-scene-1`, 2, 3], [`${u1}-scene-2`, 3, 2]]);
  assert.equal(artifacts.getPlanningArtifact(old.id).contentSha, oldBytes, "reading it changed nothing");
  assert.equal((await put(f.project.id, draft(f, ops))).status, 200);
  const now = accepted(f.project.id, "film.scenes");
  assert.deepEqual(now.content.scenes.map((scene) => scene.sequences.map((row) => [row.id, row.title])), [[[`${u0}-scene-1`, "Arrival"]], [[`${u1}-scene-2`, "The door"], [`${u1}-scene-1`, "The hall"]]],
    "each scene keeps the id its place gave it, now stored, wherever it moved");
  assert.equal(artifacts.getPlanningArtifact(old.id).contentSha, oldBytes, "the earlier version's bytes and hash stand");
  const panels = ordered((await store.getProject(f.project.id)).storyboardBoard).filter((panel) => panel.film.sceneId === u1);
  assert.deepEqual(panels.map((panel) => panel.film.directorSceneId), [`${u1}-scene-2`, `${u1}-scene-1`], "the board's panels name the scene they now sit in");
});

test("a copy, a split, a merge and a removal keep every line of dialogue, and a copy's id is freshly minted", async () => {
  const f = await fixture(); await projectAll(f);
  const [, u1] = units(f), [a, b] = ids(f, u1), derived = new Set([...ids(f, units(f)[0]), a, b]);
  /* Every shot plays at least 5 s (owner, 2026-12-06): part 2's 453 frames hold its two shots, a copy, then a split, and merge back to one take. */
  const copy = await put(f.project.id, draft(f, [{ op: "duplicate-shot", shot: a }, { op: "set-hold", shot: b, frames: 153 }]));
  assert.equal(copy.status, 200, JSON.stringify(copy.body));
  const [, minted] = ids(f, u1);
  assert.match(minted, /^film-shot-[a-f0-9]{64}$/);
  assert.equal(derived.has(minted), false, "never another shot's id");
  assert.deepEqual(ids(f, u1), [a, minted, b]);
  const list = accepted(f.project.id, "film.shots", u1).content.plan.shots;
  assert.deepEqual(list.map((shot) => [shot.durationFrames, shot.dialogue.length, shot.coverageLineIds.length]), [[150, 1, 0], [150, 0, 0], [153, 0, 1]], "the copy speaks no line");
  assert.equal(list[1].visual.words, list[0].visual.words, "the copy has its words");
  const newRow = copy.body.review.rows.find((row) => row.key === minted);
  assert.deepEqual([newRow.before, newRow.copyOf, newRow.text.map((row) => row.field)], [null, a, ["sketch", "still", "motion", "seed"]]);
  assert.equal((await store.getProject(f.project.id)).storyboardBoard.panels.filter((panel) => panel.film.sceneId === u1).length, 3, "the copy has its panel, undrawn");

  assert.equal((await put(f.project.id, draft(f, [{ op: "merge-next", shot: minted }]))).status, 200);
  assert.deepEqual(accepted(f.project.id, "film.shots", u1).content.plan.shots.map((shot) => shot.durationFrames), [150, 303]);
  assert.equal((await put(f.project.id, draft(f, [{ op: "split-shot", shot: ids(f, u1)[1], frames: 150 }]))).status, 200);
  assert.deepEqual(accepted(f.project.id, "film.shots", u1).content.plan.shots.map((shot) => shot.durationFrames), [150, 150, 153]);
  const now = ids(f, u1);
  assert.equal((await put(f.project.id, draft(f, [{ op: "merge-next", shot: now[0] }, { op: "merge-next", shot: now[0] }]))).status, 200);
  const merged = accepted(f.project.id, "film.shots", u1).content.plan.shots;
  assert.deepEqual(merged.map((shot) => [shot.id, shot.durationFrames, shot.dialogue.map((line) => line.line.id), shot.coverageLineIds]), [[a, 453, [f.material.notes.scenes[1].dialogue[0].id], []]],
    "one shot speaks the line the merged shots spoke or covered, once");
});

test("fit to bars moves each cut to the bar line within half a bar that keeps every hold a take, and never a part of the story's length", () => {
  const shot = (key, frames) => ({ key, source: key, copy: false, frames, placeId: "hall", intention: "", title: null, absorbed: [] });
  const structure = { fps: 25, targetFrames: 900, units: [{ unitId: "u", number: 1, timing: "proposed", frames: 900, divided: false, listed: false }],
    scenes: [{ id: "u-scene-1", unitId: "u", title: null, intention: "", shots: [shot("a", 290), shot("b", 310), shot("c", 300)] }] };
  const every2s = Array.from({ length: 20 }, (_, at) => at * 2);
  assert.deepEqual(draftLib.filmDraftFitToBars(structure, every2s), { ops: [{ op: "set-hold", shot: "a", frames: 300 }, { op: "set-hold", shot: "b", frames: 300 }], kept: 1 },
    "the cut at 290 moves to the bar at 300 (a and b both change); the cut at 600 is on its bar already; c keeps the part's end");
  const fitted = draftLib.applyFilmDraftOps(structure, draftLib.filmDraftFitToBars(structure, every2s).ops);
  assert.equal(fitted.ok, true);
  assert.equal(fitted.structure.scenes[0].shots.reduce((sum, row) => sum + row.frames, 0), 900, "the part's length never changes");
  const short = { ...structure, scenes: [{ ...structure.scenes[0], shots: [shot("a", 150), shot("b", 450), shot("c", 300)] }] };
  assert.deepEqual(draftLib.filmDraftFitToBars(short, Array.from({ length: 9 }, (_, at) => at * 4.8)).ops.find((op) => op.shot === "a"), undefined,
    "a cut whose nearest bar line would hold a shot under 5 s stays where it is");
  assert.deepEqual(draftLib.filmDraftFitToBars(structure, [0, 2, 4, 6, 12, 26]), { ops: [{ op: "set-hold", shot: "a", frames: 300 }, { op: "set-hold", shot: "b", frames: 300 }], kept: 1 },
    "the cut at 600 does not reach for the bar line at 650, two bars away");
});
