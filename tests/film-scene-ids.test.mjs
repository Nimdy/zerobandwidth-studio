/**
 * ONE ORDER, REAL SCENE IDS (spec §9.4 "Two orders drift", P1). The owner's film (2026-11-18): a timing of five
 * Director scenes inside one story unit, seventeen Shots built from it, and every Shot carrying the story unit's id and
 * `sceneNumber: 1`, so nothing downstream could tell one Director scene from another.
 *
 * Held here, on isolated data:
 *   - a timing recorded from now on stores each Director scene's id (v2 sequences); one recorded before keeps its bytes
 *     and hash and reads the same ids by the same rule; ids are carried, never re-derived, and never authored by the model;
 *   - the shot planner's prompt is unchanged by the ids;
 *   - a panel and the Shot built from it name their Director scene when the timing stores ids, and the existing
 *     projection check refuses a panel naming the wrong one; an earlier timing projects exactly as before;
 *   - the timeline's ribbons are Director scenes by id, on an earlier timing too;
 *   - a film recorded before scene ids, shaped like the owner's, still projects, builds and reads as its scenes;
 *   - Build puts a Film Shot at its place in the plan; refresh reports a drifted order and the fix, and moves nothing;
 *   - re-projecting a Film section puts it back in the plan's order.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture, projectAll, store, pure, writer } from "./film-projection-writer-fixture.mjs";
import path from "node:path";
import { drawEveryPanel } from "./board-drawn-fixture.mjs";
import { filmPlanFixture, sceneProposal, shotProposal } from "./film-plan-fixture.mjs";
import { filmBoardApprovalFixture } from "./film-board-approval-fixture.mjs";

const build = await import("@/lib/projects/storyboard-build-server");
const { planningJsonValue, planningSha } = await import("@/lib/projects/planning/staleness");
const { filmPlanPreview } = await import("@/lib/director/film-plan-preview");
const { filmTimeline } = await import("@/lib/projects/film-timeline");
const { filmShotInsertion, filmShotOrderDrift, filmShotOrderDriftLines } = await import("@/lib/projects/film-shot-order");
const { filmShotsMessages } = await import("@/lib/projects/planning/prompts/film-plan");
const { createFilmShotProposal, composeRecordedFilmShotProposal } = await import("@/lib/projects/planning/film-shot-proposal");
const { filmBoardProjectionErrors } = await import("@/lib/projects/planning/film-board-projection");
const { parseFilmPanelMetadata } = await import("@/lib/projects/film-board-types");

const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const sha = (value) => planningSha(planningJsonValue(value));
const byIndex = (shots) => [...shots].sort((a, b) => a.index - b.index);

/* The first story unit divided into two Director scenes, the second into one: the owner's shape, in miniature. */
const SCENES = [[{ title: "Arrival", intention: "He arrives at the steel door.", take: [0] }, { title: "Contact", intention: "He waits for an answer.", take: [1] }],
  [{ title: "The hall", intention: "The exchange goes on.", take: [0, 1] }]];
function nested(m) {
  const flat = sceneProposal(m);
  return { ...flat, scenes: flat.scenes.map((scene, at) => ({ sceneId: scene.sceneId, timing: scene.timing, intention: scene.intention,
    sequences: SCENES[at].map(({ title, intention, take }) => ({ title, intention, slots: take.map((slot) => scene.slots[slot]) })) })) };
}
/* A timing recorded from now on: each scene's id stored. */
const v2 = (m) => good(pure.compileFilmScenePlan(nested(m), m));
/* The same timing as one recorded before scene ids, exactly as the owner's film stores it: scenes with no id. */
function v1(m) {
  const plan = JSON.parse(JSON.stringify(v2(m)));
  for (const scene of plan.scenes) for (const row of scene.sequences ?? []) delete row.id;
  return good(pure.parseFilmScenePlanV1(plan));
}
const scenesArtifact = (content) => ({ id: "scenes", kind: "film.scenes", key: "", version: 1, status: "accepted", content, stale: false });

/* ------------------------------------------------------------------ the scene timing */

test("a timing recorded now stores each Director scene's id; one recorded before keeps its bytes and reads the same ids", () => {
  const m = filmPlanFixture(25, null), units = m.notes.scenes.map((scene) => scene.id), plan = v2(m);
  assert.deepEqual(plan.scenes.map((scene) => scene.sequences.map((row) => row.id)), [[`${units[0]}-scene-1`, `${units[0]}-scene-2`], [`${units[1]}-scene-1`]]);
  const stored = JSON.parse(JSON.stringify(plan));
  assert.deepEqual(good(pure.parseFilmScenePlanV1(stored)), plan);
  assert.equal(pure.validateFilmScenePlanSource(stored, m).ok, true);

  const old = JSON.parse(JSON.stringify(v1(m)));
  assert.equal(old.scenes.flatMap((scene) => scene.sequences).some((row) => Object.hasOwn(row, "id")), false);
  const reread = good(pure.validateFilmScenePlanSource(old, m));
  assert.equal(sha(reread), sha(old), "an earlier timing reads back byte for byte: its hash, and every shot plan bound to it, stand");
  assert.equal(Object.hasOwn(reread.scenes[0].sequences[0], "id"), false, "nothing is added to it on read");
  const scenes = (value) => pure.filmDirectorScenes(value).map((scene) => [scene.id, scene.unitSceneId, scene.number, scene.title, scene.firstSlot, scene.slotCount]);
  assert.deepEqual(scenes(reread), scenes(plan), "the same ids, read by the same rule");
  assert.deepEqual(pure.filmDirectorScenes(reread).map((scene) => scene.recorded), [false, false, false]);
  assert.deepEqual(pure.filmDirectorScenes(plan).map((scene) => scene.recorded), [true, true, true]);
  assert.deepEqual(pure.filmDirectorSceneOf(plan, units[0], 1)?.title, "Contact");

  const flat = good(pure.compileFilmScenePlan(sceneProposal(m), m));
  assert.deepEqual(pure.filmDirectorScenes(flat).map((scene) => [scene.id, scene.title, scene.slotCount]), [[`${units[0]}-scene-1`, null, 2], [`${units[1]}-scene-1`, null, 2]],
    "a unit the Director never divided is one scene");
});

test("a stored id is an identity: carried as recorded, never authored by the model, never shared, never mixed with none", () => {
  const m = filmPlanFixture(25, null), units = m.notes.scenes.map((scene) => scene.id), stored = JSON.parse(JSON.stringify(v2(m)));
  const moved = structuredClone(stored); moved.scenes[0].sequences[1].id = "scene-kept-through-an-edit";
  assert.equal(pure.validateFilmScenePlanSource(moved, m).ok, true);
  assert.equal(pure.filmDirectorSceneOf(good(pure.parseFilmScenePlanV1(moved)), units[0], 1).id, "scene-kept-through-an-edit", "not re-derived from its place");

  const authored = nested(m); authored.scenes[0].sequences[0].id = `${units[0]}-scene-1`;
  assert.match(pure.compileFilmScenePlan(authored, m).error, /unsupported fields \["id"\]/, "the model's proposal cannot name a scene's identity");
  const twice = structuredClone(stored); twice.scenes[0].sequences[1].id = twice.scenes[0].sequences[0].id;
  assert.match(pure.parseFilmScenePlanV1(twice).error, /repeats a scene id/);
  const across = structuredClone(stored); across.scenes[1].sequences[0].id = across.scenes[0].sequences[0].id;
  assert.match(pure.parseFilmScenePlanV1(across).error, /repeats a scene id/);
  const mixed = structuredClone(stored); delete mixed.scenes[0].sequences[1].id;
  assert.match(pure.parseFilmScenePlanV1(mixed).error, /must all carry their scene ids, or none/);
  const malformed = structuredClone(stored); malformed.scenes[0].sequences[0].id = "a scene id";
  assert.match(pure.parseFilmScenePlanV1(malformed).error, /is not a scene id/);
});

test("the shot planner reads a timing with scene ids exactly as it read one without", () => {
  const m = filmPlanFixture(25, null), unit = m.notes.scenes[0].id;
  /* As the planning pass reads it: the accepted record, through the recorded reader. */
  const recorded = (plan) => good(pure.validateFilmScenePlanSource(JSON.parse(JSON.stringify(plan)), m));
  const prompt = (plan) => filmShotsMessages(m, recorded(plan), unit, null)[1].content;
  assert.equal(prompt(v2(m)), prompt(v1(m)));
  assert.doesNotMatch(prompt(v2(m)), /-scene-1/);
});

/* ------------------------------------------------------------------ panels */

/* A Film board composed from a timing, as the projection writes it (tests/film-shot-draft.test.mjs, with this timing). */
function composedBoard(scenePlan, m) {
  const project = filmBoardApprovalFixture(), records = [], panels = [];
  for (let at = 0; at < m.notes.scenes.length; at++) {
    const plan = good(pure.compileFilmShotPlan(shotProposal(m, at), scenePlan, m)), id = `accepted-${at}`;
    const content = good(createFilmShotProposal(plan, scenePlan, m, { runSeed: 7, names: [], wardrobeReferenceSha256ByCharacter: {} }));
    records.push({ material: m, scenePlan, artifact: { id, projectId: project.id, kind: "film.shots", key: plan.sceneId, status: "accepted", content, contentSha: planningSha(content) } });
    for (const shot of good(composeRecordedFilmShotProposal(content, scenePlan, m, id)).shots) panels.push({ ...project.storyboardBoard.panels[0], ...shot.panel, id: `panel-${panels.length}`, order: panels.length });
  }
  project.storyboardBoard.panels = panels;
  return { project, records };
}

test("a panel names its Director scene when the timing stores ids, the projection check holds it to that scene, and an earlier timing projects as before", () => {
  const m = filmPlanFixture(25, null), units = m.notes.scenes.map((scene) => scene.id);
  const now = composedBoard(v2(m), m);
  assert.deepEqual(filmBoardProjectionErrors(now.project, now.records), []);
  assert.deepEqual(now.project.storyboardBoard.panels.map((panel) => [panel.film.sceneId, panel.film.directorSceneId]),
    [[units[0], `${units[0]}-scene-1`], [units[0], `${units[0]}-scene-2`], [units[1], `${units[1]}-scene-1`], [units[1], `${units[1]}-scene-1`]]);
  assert.ok(now.project.storyboardBoard.panels.every((panel) => parseFilmPanelMetadata(panel.film)));
  const wrong = structuredClone(now.project); wrong.storyboardBoard.panels[1].film.directorSceneId = `${units[0]}-scene-1`;
  assert.match(filmBoardProjectionErrors(wrong, now.records).map((row) => row.reason).join(" "), /differs from its exact accepted shot artifact/, "a panel naming another scene is refused");
  const dropped = structuredClone(now.project); delete dropped.storyboardBoard.panels[1].film.directorSceneId;
  assert.ok(filmBoardProjectionErrors(dropped, now.records).length, "and so is one that drops it");

  const before = composedBoard(v1(m), m);
  assert.deepEqual(filmBoardProjectionErrors(before.project, before.records), []);
  assert.equal(before.project.storyboardBoard.panels.some((panel) => Object.hasOwn(panel.film, "directorSceneId")), false, "an earlier timing's metadata is what it always was");
});

test("the timeline's ribbons are the Director's scenes by id, on an earlier timing too; with no plan, panels that name their scene still group by it", () => {
  const m = filmPlanFixture(25, null), units = m.notes.scenes.map((scene) => scene.id), ids = [`${units[0]}-scene-1`, `${units[0]}-scene-2`, `${units[1]}-scene-1`];
  for (const timing of [v1, v2]) {
    const plan = timing(m), { project } = composedBoard(plan, m);
    const timeline = filmTimeline({ preview: filmPlanPreview({ artifacts: [scenesArtifact(JSON.parse(JSON.stringify(plan)))] }), panels: project.storyboardBoard.panels, shots: [] });
    assert.deepEqual(timeline.ribbons.map((ribbon) => [ribbon.id, ribbon.title, ribbon.unit, ribbon.slots.length]), [[ids[0], "Arrival", units[0], 1], [ids[1], "Contact", units[0], 1], [ids[2], "The hall", units[1], 2]]);
    assert.deepEqual(timeline.slots.map((slot) => [slot.sceneId, slot.unitId, slot.slot, slot.panel?.id]), [[ids[0], units[0], 0, "panel-0"], [ids[1], units[0], 1, "panel-1"], [ids[2], units[1], 0, "panel-2"], [ids[2], units[1], 1, "panel-3"]]);
  }
  const board = (plan) => filmTimeline({ preview: null, panels: composedBoard(plan, m).project.storyboardBoard.panels, shots: [] }).ribbons;
  assert.deepEqual(board(v2(m)).map((ribbon) => [ribbon.id, ribbon.number, ribbon.slots.length]), [[ids[0], 1, 1], [ids[1], 2, 1], [ids[2], 3, 2]]);
  assert.deepEqual(board(v1(m)).map((ribbon) => [ribbon.id, ribbon.number, ribbon.slots.length]), [[null, 1, 2], [null, 2, 2]], "an earlier board groups by its bands, as it always has");
});

/* ------------------------------------------------------------------ the Shots' order */

/* Four Film panels, in the plan's order, as the board holds them. */
function filmPanels(count) {
  const m = filmPlanFixture(25, null), films = composedBoard(v2(m), m).project.storyboardBoard.panels.map((panel) => panel.film);
  return films.slice(0, count).map((film, order) => ({ id: `p${order}`, order, film }));
}

test("Build puts a Film Shot at its place in the plan: after the nearest earlier one, else before the nearest later one, else at the end", () => {
  const panels = filmPanels(4);
  const shot = (id, index, panel) => ({ id, index, storyboardPanelId: panel });
  assert.deepEqual(filmShotInsertion(panels, [], "p0"), { index: 1, shift: false }, "the first Shot");
  assert.deepEqual(filmShotInsertion(panels, [shot("a", 1, "p0"), shot("b", 2, "p1")], "p2"), { index: 3, shift: false }, "a full build appends in plan order");
  assert.deepEqual(filmShotInsertion(panels, [shot("b", 2, "p1"), shot("c", 3, "p2")], "p0"), { index: 2, shift: true }, "before the nearest later one");
  assert.deepEqual(filmShotInsertion(panels, [shot("a", 1, "p0"), shot("c", 3, "p2")], "p1"), { index: 2, shift: false }, "into the gap a delete left");
  assert.deepEqual(filmShotInsertion(panels, [shot("a", 1, "p0"), shot("h", 2, null), shot("c", 3, "p2")], "p1"), { index: 2, shift: true }, "right after its plan predecessor, ahead of a Shot made by hand");
  assert.equal(filmShotInsertion(panels, [], "not-a-film-panel"), null);
});

test("refresh reads a drifted order against the plan and the order that fixes it, leaving hand Shots where they stand", () => {
  const panels = filmPanels(3);
  const shots =[{ id: "c", index: 0, label: "Third", storyboardPanelId: "p2" }, { id: "h", index: 1, label: "By hand" }, { id: "a", index: 2, label: "First", storyboardPanelId: "p0" }, { id: "b", index: 3, label: "Second", storyboardPanelId: "p1" }];
  const drift = filmShotOrderDrift(panels, shots);
  assert.deepEqual([drift.inOrder, drift.current, drift.proposed], [false, ["c", "h", "a", "b"], ["a", "h", "b", "c"]]);
  assert.deepEqual(drift.moves, [{ shotId: "a", label: "First", from: 3, to: 1 }, { shotId: "b", label: "Second", from: 4, to: 3 }, { shotId: "c", label: "Third", from: 1, to: 4 }]);
  assert.deepEqual(filmShotOrderDriftLines(drift), ["3 Shots play out of the plan's order. Nothing was moved. In the plan's order “First” is shot 1 (now 3), “Second” is shot 3 (now 4), “Third” is shot 4 (now 1)."]);
  assert.equal(filmShotOrderDrift(panels, [shots[2], shots[3]]).inOrder, true);
  assert.deepEqual(filmShotOrderDriftLines(filmShotOrderDrift(panels, [shots[2], shots[3]])), []);
  assert.equal(filmShotOrderDrift(panels, [shots[1]]), null, "no Film Shot, nothing to follow");
});

/* ------------------------------------------------------------------ the store, end to end */

async function approve(projectId) {
  /* Drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), projectId);
  try { return await store.setStoryboardBoardApproval(projectId, true); } catch (error) {
    if (!error.openBlocks) throw error;
    return store.setStoryboardBoardApproval(projectId, true, { acknowledge: error.openBlocks.map((row) => ({ code: row.code, panelId: row.panelId ?? null, note: "Explicit artist fixture acknowledgement of this recorded finding." })) });
  }
}
async function ready(scenes) { const f = await fixture({ source: true, scenes }); await projectAll(f); await approve(f.project.id); return f; }
const timelineOf = (f, project) => filmTimeline({ preview: filmPlanPreview({ artifacts: [scenesArtifact(f.rows.find((row) => row.kind === "film.scenes").content)] }),
  panels: project.storyboardBoard.panels, shots: project.shots });

test("a film recorded before scene ids, shaped like the owner's (one story unit's id on every Shot of several scenes), still projects, builds and reads as its scenes", async () => {
  const f = await ready(v1), units = f.material.notes.scenes.map((scene) => scene.id);
  const stored = f.rows.find((row) => row.kind === "film.scenes");
  assert.equal(stored.content.scenes[0].sequences.some((row) => Object.hasOwn(row, "id")), false, "the timing stores no scene ids");
  const projected = await store.getProject(f.project.id);
  assert.equal(projected.storyboardBoard.panels.some((panel) => Object.hasOwn(panel.film, "directorSceneId")), false, "and its projection writes none");

  const built = await build.buildProjectFromStoryboardBoard(f.project.id);
  assert.equal(built.outcome, "built", JSON.stringify(built));
  const project = await store.getProject(f.project.id);
  assert.deepEqual(byIndex(project.shots).map((shot) => [shot.index, shot.sceneNumber, shot.film.sceneId, shot.film.slot, Object.hasOwn(shot.film, "directorSceneId")]),
    [[1, 1, units[0], 0, false], [2, 1, units[0], 1, false], [3, 2, units[1], 0, false], [4, 2, units[1], 1, false]]);
  assert.ok(project.shots.every((shot) => shot.film.scenePlanSha256 === sha(stored.content)), "bound to the timing's own unchanged hash");

  const timeline = timelineOf(f, project);
  assert.deepEqual(timeline.ribbons.map((ribbon) => [ribbon.id, ribbon.title, ribbon.slots.map((slot) => slot.shot?.storyboardPanelId === slot.panel?.id && !!slot.shot)]),
    [[`${units[0]}-scene-1`, "Arrival", [true]], [`${units[0]}-scene-2`, "Contact", [true]], [`${units[1]}-scene-1`, "The hall", [true, true]]], "two Director scenes of one story unit, told apart");
  assert.deepEqual([timeline.unplacedPanels, timeline.unplacedShots], [0, 0]);

  const refreshed = await build.refreshProjectShotsFromStoryboardBoard(f.project.id);
  assert.deepEqual([refreshed.outcome, refreshed.refreshed.length, refreshed.order.inOrder], ["refreshed", 0, true]);
});

test("a film timed now: the panels and the Shots built from them carry their Director scene, and the timeline reads it off them", async () => {
  const f = await ready(v2), units = f.material.notes.scenes.map((scene) => scene.id);
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const project = await store.getProject(f.project.id);
  assert.deepEqual(byIndex(project.shots).map((shot) => [shot.film.sceneId, shot.film.directorSceneId]),
    [[units[0], `${units[0]}-scene-1`], [units[0], `${units[0]}-scene-2`], [units[1], `${units[1]}-scene-1`], [units[1], `${units[1]}-scene-1`]]);
  for (const slot of timelineOf(f, project).slots) assert.equal(slot.sceneId, slot.shot.film.directorSceneId);
});

test("Build puts a rebuilt Shot back at its place in the plan, moving only the index of the Shots after it", async () => {
  const f = await ready(v2);
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const panelOrder = [...(await store.getProject(f.project.id)).storyboardBoard.panels].sort((a, b) => a.order - b.order).map((panel) => panel.id);
  const first = byIndex((await store.getProject(f.project.id)).shots)[0];
  assert.equal((await store.deleteShot(f.project.id, first.id)).outcome, "deleted");
  const before = (await store.getProject(f.project.id)).shots;
  const rebuilt = await build.buildProjectFromStoryboardBoard(f.project.id);
  assert.deepEqual([rebuilt.outcome, rebuilt.shots.length], ["built", 1]);
  const after = (await store.getProject(f.project.id)).shots;
  assert.deepEqual(byIndex(after).map((shot) => shot.storyboardPanelId), panelOrder, "the film plays in the plan's order, not with the rebuilt shot last");
  assert.deepEqual(byIndex(after).map((shot) => shot.index), [2, 3, 4, 5]);
  for (const shot of before) {
    const moved = after.find((row) => row.id === shot.id);
    assert.equal(moved.index, shot.index + 1);
    const { index: _a, updatedAt: _b, ...rest } = moved, { index: _c, updatedAt: _d, ...was } = shot;
    assert.deepEqual(rest, was, "nothing but its place changes");
  }
});

test("refresh reports Shots moved off the plan's order and the order that fixes them, and moves none", async () => {
  const f = await ready(v2);
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const planned = byIndex((await store.getProject(f.project.id)).shots).map((shot) => shot.id);
  /* A Film's Shots can no longer leave the plan's order through any writer (P3: reorderShots refuses it, and the Shot
     order proposal follows the plan), so the drift a store made before P3 could hold is set on the record directly. */
  {
    const { readFile, writeFile } = await import("node:fs/promises");
    const file = (await import("node:path")).join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
    const db = JSON.parse(await readFile(file, "utf8")), stored = db.projects.find((row) => row.id === f.project.id);
    const swapped = [planned[1], planned[0], planned[2], planned[3]];
    for (const shot of stored.shots) shot.index = swapped.indexOf(shot.id);
    await writeFile(file, JSON.stringify(db));
  }
  await assert.rejects(store.reorderShots(f.project.id, [planned[0], planned[2], planned[1], planned[3]]), /On a Film each built Shot plays in its plan's place/,
    "a direct reorder that leaves the plan's order is refused");
  const indices = Object.fromEntries((await store.getProject(f.project.id)).shots.map((shot) => [shot.id, shot.index]));
  const result = await build.refreshProjectShotsFromStoryboardBoard(f.project.id);
  assert.equal(result.outcome, "refreshed");
  assert.deepEqual([result.order.inOrder, result.order.proposed, result.order.moves.map((move) => [move.shotId, move.from, move.to])],
    [false, planned, [[planned[0], 2, 1], [planned[1], 1, 2]]]);
  assert.match(filmShotOrderDriftLines(result.order)[0], /^2 Shots play out of the plan's order\. Nothing was moved\./);
  assert.deepEqual(Object.fromEntries((await store.getProject(f.project.id)).shots.map((shot) => [shot.id, shot.index])), indices, "the refresh never reorders");
});

test("re-projecting a Film section puts it back in the plan's order on a board a hand reorder moved", async () => {
  const f = await fixture({ source: true });
  await projectAll(f);
  const panels = (await store.getProject(f.project.id)).storyboardBoard.panels;
  await store.reorderStoryboardPanels(f.project.id, [...panels].sort((a, b) => b.order - a.order).map((panel) => panel.id));
  assert.equal((await build.previewStoryboardBuild(f.project.id)).outcome, "invalid-film-plan", "a Film board off the plan's order is refused");
  for (const artifact of f.shots) await writer.projectFilmSceneShots({ projectId: f.project.id, artifact, confirm: [] });
  const mended = [...(await store.getProject(f.project.id)).storyboardBoard.panels].sort((a, b) => a.order - b.order);
  const units = f.material.notes.scenes.map((scene) => scene.id);
  assert.deepEqual(mended.map((panel) => [panel.film.sceneId, panel.film.slot]), [[units[0], 0], [units[0], 1], [units[1], 0], [units[1], 1]]);
  assert.deepEqual(mended.map((panel) => panel.id).sort(), panels.map((panel) => panel.id).sort(), "the same panels, drawings kept");
  assert.equal((await build.previewStoryboardBuild(f.project.id)).outcome, "ready");
  const stamp = (await store.getProject(f.project.id)).storyboardBoard.updatedAt;
  await writer.projectFilmSceneShots({ projectId: f.project.id, artifact: f.shots[0], confirm: [] });
  assert.equal((await store.getProject(f.project.id)).storyboardBoard.updatedAt, stamp, "a section already in its place writes nothing");
});
