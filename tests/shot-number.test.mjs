/**
 * A SHOT'S NUMBER IS ITS PLACE IN THE FILM, NOT ITS STORED KEY (2026-12-12). `Shot.index` orders the film; a build wrote
 * it from 1, every reorder wrote it from 0, a delete leaves a gap. The board and the Editor numbered by place ("01"),
 * while other surfaces printed the key: "Fix Shot 0", "Retaking Shot 0", a filmstrip "00". Every surface now reads
 * `shot-number.ts`, and every reorder writes the creation convention, so a reordered film's keys run 1..n.
 *
 * Old records are not rewritten: a project whose keys start at 0 (The Last Relay) still says "Shot 1" for its first
 * Shot because the surfaces count places. The Director's own resolution of "Shot N" / "@Shot N" is unchanged here (it
 * names the stored key, and its recorded proposals and authority grammar hold that key; see `shot-number.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/projects/store";
import { shotNumber, shotNumberLabel, shotNumbers } from "@/lib/projects/shot-number";
import { filmShotNumber } from "@/lib/projects/film-multishot";
import { filmDock } from "@/lib/projects/film-dock";
import { editShotNumber } from "@/lib/projects/edit-ai-operations";
import { filmStillStep } from "@/lib/director/film-still-step";
import { componentRuntime, renderedButton, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

/** A film as a reorder before 2026-12-12 left it: keys 0, 1, 2. */
const legacy = () => [0, 1, 2].map((index) => mkShot({ id: `s${index}`, index, label: `Beat ${index}` }));

test("the number is the 1-based place in play order, whatever the stored keys", () => {
  const numbered = (shots) => shots.map((shot) => [shot.id, shotNumber(shot, shots)]);
  assert.deepEqual(numbered(legacy()), [["s0", 1], ["s1", 2], ["s2", 3]], "keys from 0");
  const gapped = [1, 2, 5].map((index) => ({ id: `g${index}`, index }));
  assert.deepEqual(numbered(gapped), [["g1", 1], ["g2", 2], ["g5", 3]], "a delete's gap is not a number");
  const shuffled = [{ id: "c", index: 3 }, { id: "a", index: 1 }, { id: "b", index: 2 }];
  assert.deepEqual([...shotNumbers(shuffled)], [["a", 1], ["b", 2], ["c", 3]], "the record's array order is not the film's");
  const tied = [{ id: "x", index: 4 }, { id: "y", index: 4 }];
  assert.deepEqual([...shotNumbers(tied)], [["x", 1], ["y", 2]], "a tie keeps array order, as every index sort does");
  assert.equal(shotNumber({ id: "binned", index: 7 }, gapped), 7, "a Shot outside the film keeps its last key");
  assert.equal(shotNumberLabel(3), "03");
  for (const shot of gapped) assert.equal(filmShotNumber(gapped, shot.id), shotNumberLabel(shotNumber(shot, gapped)), "the multishot number is the same rule");
});

test("on a film whose keys start at 0, each surface names the first Shot 1", async (context) => {
  const shots = legacy();
  const project = { ...mkProject(shots), id: "legacy" };
  assert.deepEqual(filmDock({ timeline: null, shots, lens: "still" }).slots.map((slot) => [slot.number, slot.shot.id]), [[1, "s0"], [2, "s1"], [3, "s2"]], "the filmstrip");
  assert.equal(editShotNumber(shots[0], shots), "01", "the Editor's AI popovers");
  const step = filmStillStep(mkProject(shots), "s0");
  assert.equal(step.shot.number, 1);
  assert.equal(step.next.number, 2);
  assert.match(step.title, /^Shot 1 of 3 · Beat 0$/, "the Director's still step");

  context.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-review-fix"] });
  context.after(() => runtime.dispose());
  const { EditReviewFix } = await runtime.load("@/components/editor/edit-review-fix");
  const tree = runtime.render(EditReviewFix, { project, shot: { ...shots[0], keyframe: ref("k.png"), clip: ref("c.mp4", "video"), clipRunId: "run" },
    onProjectUpdated: () => {}, onOpenMotion: () => {}, onOpenEditor: () => {} });
  assert.match(renderedText(tree), /Fix Shot 1\b/, "the Edit step's fix panel");
  assert.doesNotMatch(renderedText(tree), /Shot 0/);
  assert.ok(renderedButton(tree, "New take of Shot 1 · GPU"));
});

const keys = (project) => Object.fromEntries(project.shots.map((shot) => [shot.id, shot.index]));
async function film() {
  const project = await store.createProject({ name: "Shot number sandbox" });
  const a = await store.addShot(project.id, { label: "Arrival", prompt: "Arrival" });
  const b = await store.addShot(project.id, { label: "Door", prompt: "Door" });
  const c = await store.addShot(project.id, { label: "Departure", prompt: "Departure" });
  return { id: project.id, a: a.id, b: b.id, c: c.id };
}

test("building writes keys from 1, and every reorder writes them from 1 too", async () => {
  const f = await film();
  assert.deepEqual(keys(await store.getProject(f.id)), { [f.a]: 1, [f.b]: 2, [f.c]: 3 }, "the creation convention");
  assert.deepEqual(keys(await store.reorderShots(f.id, [f.c, f.a, f.b])), { [f.c]: 1, [f.a]: 2, [f.b]: 3 }, "a drag on the timeline");
  await store.restoreShotOrder(f.id);
  assert.deepEqual(keys(await store.getProject(f.id)), { [f.a]: 1, [f.b]: 2, [f.c]: 3 }, "the undo");
  const remapped = await store.remapShotsToSlots(f.id, [
    { shotId: f.b, start: 0, end: 4, scene: 1 }, { shotId: f.a, start: 4, end: 8, scene: 1 }, { shotId: f.c, start: 8, end: 12, scene: 1 },
  ]);
  assert.deepEqual(keys(remapped), { [f.b]: 1, [f.a]: 2, [f.c]: 3 }, "the song-slot remap");

  const scenes = await film();
  await store.updateShot(scenes.id, scenes.a, { sceneNumber: 1 });
  await store.updateShot(scenes.id, scenes.b, { sceneNumber: 1 });
  await store.updateShot(scenes.id, scenes.c, { sceneNumber: 2 });
  assert.deepEqual(keys(await store.reorderScenes(scenes.id, [2, 1])), { [scenes.c]: 1, [scenes.a]: 2, [scenes.b]: 3 }, "a scene reorder");
});

test("a reorder on a film stored from 0 writes 1..n and changes nothing else", async () => {
  const f = await film();
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await readFile(file, "utf8"));
  for (const shot of db.projects.find((row) => row.id === f.id).shots) shot.index -= 1;
  await writeFile(file, JSON.stringify(db));
  const before = await store.getProject(f.id);
  assert.deepEqual(keys(before), { [f.a]: 0, [f.b]: 1, [f.c]: 2 }, "an old record is read as it was stored, never rewritten on read");
  const after = await store.reorderShots(f.id, [f.b, f.a, f.c]);
  assert.deepEqual(keys(after), { [f.b]: 1, [f.a]: 2, [f.c]: 3 });
  assert.deepEqual(after.originalShotOrder, [f.a, f.b, f.c], "the undo still knows the order before");
  const rest = ({ index, updatedAt, audioStart, audioEnd, durationSeconds, sceneNumber, ...other }) => other;
  for (const shot of before.shots) assert.deepEqual(rest(after.shots.find((row) => row.id === shot.id)), rest(shot), "only the order fields move");
});
