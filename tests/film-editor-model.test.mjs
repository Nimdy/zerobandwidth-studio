/**
 * THE WHOLE-FILM EDITOR, READ (Editor mode's main view, P10). Held here: the model reads the film in order at every
 * stage (sketch, still and clip side by side), each slot's state from the GPU ledger before its own record, its best
 * picture (the clip, else the still, else the sketch, else the plan's placeholder), its takes from its Runs, the
 * out-of-date readings that already exist, each scene's GPU minutes (measured from this machine's telemetry, the rest
 * an estimate from its medians, or none where nothing was measured), and the gestures' arithmetic: where a drag lands
 * and the exact operations each gesture becomes (a plan draft's, or a Shot order proposal's).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkShot } from "./helpers.mjs";
import { filmPlanPreview } from "@/lib/director/film-plan-preview";
import { filmTimeline } from "@/lib/projects/film-timeline";
import {
  filmEditorCuts, filmEditorGpuWords, filmEditorHoldDraft, filmEditorModel, filmEditorMonitorNote, filmEditorMoveDraft, filmEditorOrder, filmEditorOrderRequest,
  filmEditorSceneDraft, filmEditorSceneDrop, filmEditorSceneGpuWords, filmEditorShotAt, filmEditorShotDrop, filmEditorShotsWith, filmEditorShotVisual,
  filmEditorSnap, filmEditorSnapGrid, filmEditorSplit, filmEditorTakeWords, filmEditorTimecode, filmEditorFramingOf,
} from "@/lib/projects/film-editor-model";

const FPS = 24;
const ref = (filename) => ({ filename, subfolder: "tests", type: "output" });
const hex = (n) => n.toString(16).repeat(64);

function scenePlan() {
  const scene = (sceneId, sceneNumber, startFrame, slots, extra = {}) => {
    let at = 0;
    const rows = slots.map(([durationFrames, placeId, intention], slot) => { const row = { slot, startFrame: at, durationFrames, placeId, intention }; at += durationFrames; return row; });
    return { sceneId, sceneNumber, startFrame, durationFrames: at, timing: { origin: "proposed", durationFrames: at, reason: "Covers it." }, intention: `Story scene ${sceneNumber}`, slots: rows, ...extra };
  };
  return { version: 1, clock: { version: 1, fps: FPS, targetDurationSeconds: 20 }, target: { decimalSeconds: "20", durationFrames: 480, fps: FPS }, totalFrames: 384, status: "ready", conflicts: [],
    scenes: [
      scene("scene-a", 1, 0, [[48, "the-vault", "She enters."], [72, "the-vault", "She looks around."], [96, "the-core", "She touches it."]],
        { sequences: [{ title: "Arrival", intention: "She arrives.", firstSlot: 0, slotCount: 2 }, { title: "Contact", intention: "She touches it.", firstSlot: 2, slotCount: 1 }] }),
      scene("scene-b", 2, 216, [[120, "the-core", "Light fills the room."], [48, "the-core", "Quiet."]]),
    ] };
}
const art = (id, kind, key, version, status, content) => ({ id, kind, key, version, status, content, stale: false, findings: [] });
const preview = () => filmPlanPreview({ artifacts: [art("scenes-1", "film.scenes", "", 1, "accepted", scenePlan())], placeNames: ["The Vault", "The Core"] });
const film = (sceneId, slot, startFrame, durationFrames) => ({ version: 1, timing: "frames", sourceSha256: hex(1), clockSha256: hex(2), castPolicySha256: hex(3), scenePlanSha256: hex(4),
  shotPlanSha256: hex(5), artifactId: "shots-1", sceneId, shotId: `film-shot-${hex(sceneId === "scene-a" ? slot : slot + 8)}`, slot, fps: FPS, startFrame, durationFrames, dialogue: [], coverageLineIds: [] });
const panel = (id, order, sceneNumber, metadata, fields = {}) => ({ id, order, sceneNumber, beat: `Beat ${id}`, sketchPrompt: "", seed: 1, camera: "static", subjectArrows: [], holdSeconds: metadata.durationFrames / FPS,
  film: metadata, plan: { timing: "frames", artifactId: metadata.artifactId, slot: metadata.slot }, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "", ...fields });
const drawn = (id) => ({ ref: ref(`${id}.png`), runId: `run-${id}`, width: 1184, height: 880 });
const PANELS = [
  panel("a0", 0, 1, film("scene-a", 0, 0, 48), { art: drawn("a0") }),
  panel("a1", 1, 1, film("scene-a", 1, 48, 72), { art: drawn("a1") }),
  panel("a2", 2, 1, film("scene-a", 2, 120, 96), { art: drawn("a2") }),
  panel("b0", 3, 2, film("scene-b", 0, 216, 120), { art: drawn("b0") }),
  panel("b1", 4, 2, film("scene-b", 1, 336, 48)),
];
const SHOTS = [
  { ...mkShot({ id: "shot-a0", index: 1, label: "Enter" }), storyboardPanelId: "a0", keyframe: ref("still-a0.png"), keyframeRunId: "still-1", clip: ref("clip-a0.mp4"), clipRunId: "clip-1", status: "completed" },
  { ...mkShot({ id: "shot-a1", index: 2, label: "Look" }), storyboardPanelId: "a1", keyframe: ref("still-a1.png"), keyframeRunId: "still-2", clip: null, status: "completed",
    stillDirection: { version: 1, exactInstruction: "She looks around.", inputs: [], treatment: { mode: "custom", text: "x" }, compositionText: "", subjectText: "", revision: hex(7), acceptedAt: "2026-11-18T12:00:00.000Z" } },
  { ...mkShot({ id: "shot-a2", index: 3, label: "Touch" }), storyboardPanelId: "a2", keyframe: null, clip: null, status: "draft" },
  { ...mkShot({ id: "shot-b0", index: 4, label: "Light" }), storyboardPanelId: "b0", keyframe: null, clip: null, status: "draft" },
];
const run = (runId, kind, createdAt, fields = {}) => ({ runId, kind, status: "succeeded", createdAt, finishedAt: createdAt, output: null, sha256: hex(9), byteLength: 1, seed: 1, admittedSeed: 1,
  packageId: null, seconds: null, error: null, fromStillSha256: null, receipt: true, ...fields });
const RUNS = {
  "shot-a0": [run("still-1", "still", "2026-11-18T10:00:00.000Z", { output: ref("still-a0.png"), sha256: hex(10) }), run("clip-0", "clip", "2026-11-18T10:05:00.000Z", { output: ref("clip-old.mp4"), fromStillSha256: hex(10) }),
    run("clip-1", "clip", "2026-11-18T10:10:00.000Z", { output: ref("clip-a0.mp4"), fromStillSha256: hex(11) })],
  "shot-a1": [run("still-2", "still", "2026-11-18T11:00:00.000Z", { output: ref("still-a1.png") })],
};
const RENDERS = [
  { id: "r1", kind: "workflow-package-project-keyframe", stage: "keyframe", status: "succeeded", shotId: "shot-a0", projectId: "p", seconds: 120, at: "", error: null },
  { id: "r2", kind: "render-stage", stage: "clip", status: "succeeded", shotId: "shot-a0", projectId: "p", seconds: 360, at: "", error: null },
  { id: "r3", kind: "workflow-package-project-keyframe", stage: "keyframe", status: "succeeded", shotId: "shot-a1", projectId: "p", seconds: 180, at: "", error: null },
  { id: "r4", kind: "workflow-package-project-keyframe", stage: "keyframe", status: "succeeded", shotId: "shot-a1", projectId: "another", seconds: 999, at: "", error: null },
];
function model(extra = {}) {
  const timeline = filmTimeline({ preview: preview(), panels: PANELS, shots: SHOTS, staleSketchPanelIds: [] });
  return filmEditorModel({ projectId: "p", timeline, shots: SHOTS, panels: PANELS, runs: RUNS, renders: RENDERS, ...extra });
}

test("every slot of the film, in order, at whatever stage it has reached: clip, still, sketch or nothing drawn yet", () => {
  const m = model();
  assert.equal(m.source, "plan");
  assert.deepEqual(m.scenes.map((scene) => scene.shots.map((shot) => shot.label)), [["01", "02"], ["03"], ["04", "05"]]);
  assert.deepEqual(m.scenes.slice(0, 2).map((scene) => scene.title), ["Arrival", "Contact"]);
  assert.deepEqual(m.shots.map((shot) => shot.state), ["clip", "still", "sketch", "sketch", "plan"]);
  assert.deepEqual(m.counts, { clip: 1, rendering: 0, queued: 0, still: 1, sketch: 2, plan: 1 });
  assert.equal(m.totalSeconds, 384 / FPS);
  assert.deepEqual(m.shots.map((shot) => shot.startSeconds), [0, 2, 5, 9, 14]);
});

test("the best picture per slot: the clip plays over its still, a still or a sketch holds, a slot with nothing shows the plan", () => {
  const [clip, still, sketch, , planned] = model().shots;
  assert.deepEqual(clip.picture, { kind: "clip", ref: ref("still-a0.png"), video: ref("clip-a0.mp4") });
  assert.deepEqual(still.picture, { kind: "still", ref: ref("still-a1.png"), video: null });
  assert.deepEqual(sketch.picture, { kind: "sketch", ref: ref("a2.png"), video: null });
  assert.deepEqual(planned.picture, { kind: "plan", ref: null, video: null });
  assert.ok(planned.placeholder, "the plan's placeholder stands in");
  assert.equal(filmEditorMonitorNote(still), "Still · holds until it is animated");
  assert.equal(filmEditorMonitorNote(sketch), "Sketch · the board panel holds until a still exists");
  assert.equal(filmEditorMonitorNote(clip), null);
});

test("the GPU ledger leads the slot's state, with each job's place in the film's line", () => {
  const m = model({ activeWork: [{ shotId: "shot-b0", stage: "keyframe", status: "queued", runId: "q2" }, { shotId: "shot-a2", stage: "keyframe", status: "running", runId: "q1" }, { shotId: "shot-a1", stage: "clip", status: "queued", runId: "q3" }] });
  const [, look, touch, light] = m.shots;
  assert.equal(touch.state, "rendering"); assert.deepEqual(touch.job, { stage: "still", status: "running", runId: "q1", place: 0 });
  assert.equal(light.state, "queued"); assert.equal(light.job.place, 1);
  assert.equal(look.state, "queued"); assert.equal(look.job.stage, "clip"); assert.equal(look.job.place, 2);
  assert.equal(m.running?.label, "03");
  assert.equal(m.queued, 2);
  assert.equal(filmEditorMonitorNote(light), "Queued · next for the GPU");
  /* The sampler's percent, and the time left from this machine's still median (180 s) less what has passed. */
  assert.equal(filmEditorGpuWords(m, { progress: { value: 21, max: 50 }, elapsedSeconds: 162, machineQueued: 3 }), "Drawing the still for 03 · 42% · about 0:18 left · 3 queued");
  assert.equal(filmEditorGpuWords(model()), "idle · nothing queued");
  assert.equal(filmEditorGpuWords(model({ renders: null, activeWork: [{ shotId: "shot-a1", stage: "clip", status: "running", runId: "x" }] }), { elapsedSeconds: 10 }), "Animating 02", "no median, no time is said");
});

test("takes come from the Runs, and the out-of-date readings that already exist are said per layer", () => {
  const m = model({ staleSketchPanelIds: ["a2"], staleStillShotIds: [] });
  const [clip, still, sketch] = m.shots;
  assert.deepEqual(clip.takes, { kind: "clip", total: 2, selected: 2, live: 0 });
  assert.equal(filmEditorTakeWords(clip.takes), "Take 2 of 2 · the shot's");
  assert.deepEqual(still.takes, { kind: "still", total: 1, selected: 1, live: 0 });
  assert.deepEqual(clip.stale.map((entry) => entry.layer), ["clip"], "a clip made from an earlier still");
  assert.deepEqual(still.stale.map((entry) => entry.reason), ["Its words were bound after this still was drawn."]);
  assert.deepEqual(sketch.stale.map((entry) => entry.layer), ["sketch"]);
  assert.equal(model().shots[3].takes, null, "a shot whose Runs were not read has no count, rather than a wrong one");
});

test("a clip's sound is its shot's selected take, by the digest its Run recorded, and only when that take's file is the clip the monitor plays", () => {
  const runs = (fields) => ({ ...RUNS, "shot-a0": [run("clip-0", "clip", "2026-11-18T10:05:00.000Z", { output: ref("clip-old.mp4"), sha256: hex(13), seconds: 6 }),
    run("clip-1", "clip", "2026-11-18T10:10:00.000Z", { output: ref("clip-a0.mp4"), sha256: hex(12), seconds: 5.04, ...fields })] });
  const [clip, still, sketch] = model({ runs: runs({}) }).shots;
  assert.deepEqual(clip.sound, { sha256: hex(12), shotId: "shot-a0", seconds: 5.04 }, "the selected take, never the earlier one");
  assert.equal(still.sound, null, "a still has no sound");
  assert.equal(sketch.sound, null, "nor a slot with no shot built");
  assert.equal(model({ runs: runs({ seconds: null }) }).shots[0].sound.seconds, null, "a take whose length was not measured says so");
  assert.equal(model({ runs: runs({ sha256: null }) }).shots[0].sound, null, "a take with no recorded digest gives no sound to ask for");
  assert.equal(model({ runs: {} }).shots[0].sound, null, "before its Runs are read, nothing is asked");
  /* The shot names a Run whose file is not its clip (the clip was replaced since): that Run's digest is not the clip's sound. */
  const elsewhere = SHOTS.map((shot) => shot.id === "shot-a0" ? { ...shot, clipRunId: "clip-0" } : shot);
  const timeline = filmTimeline({ preview: preview(), panels: PANELS, shots: elsewhere, staleSketchPanelIds: [] });
  assert.equal(filmEditorModel({ projectId: "p", timeline, shots: elsewhere, panels: PANELS, runs: runs({}) }).shots[0].sound, null);
});

test("each scene's GPU minutes: measured from this project's telemetry, the rest estimated from the medians, or not guessed", () => {
  const [arrival, contact, second] = model().scenes;
  assert.equal(arrival.gpu.spentSeconds, 660, "both shots' renders, never another project's");
  assert.equal(arrival.gpu.spentRuns, 3);
  assert.deepEqual([arrival.gpu.stillsLeft, arrival.gpu.clipsLeft], [0, 1]);
  assert.equal(arrival.gpu.toFinishSeconds, 360, "one clip at the clip median");
  assert.equal(contact.gpu.toFinishSeconds, 180 + 360, "a still and a clip, at the medians");
  assert.deepEqual(filmEditorSceneGpuWords(arrival.gpu).spent, "11 GPU min");
  assert.match(filmEditorSceneGpuWords(arrival.gpu).left, /≈6 min to finish/);
  assert.match(filmEditorSceneGpuWords(arrival.gpu).basis, /measured: 3 renders/);
  assert.equal(second.gpu.spentSeconds, 0);
  const unmeasured = model({ renders: [] }).scenes[1];
  assert.equal(unmeasured.gpu.toFinishSeconds, null);
  assert.equal(filmEditorSceneGpuWords(unmeasured.gpu).left, "time to finish not measured here yet");
});

test("without a plan the film is its board, and without a board its Shots: the editor still has every stage", () => {
  const shots = SHOTS.map((shot) => ({ ...shot, storyboardPanelId: null }));
  const m = filmEditorModel({ projectId: "p", timeline: null, shots, runs: {} });
  assert.equal(m.source, "shots");
  assert.deepEqual(m.shots.map((shot) => shot.state), ["clip", "still", "plan", "plan"]);
  assert.equal(m.scenes.length, 1);
  assert.equal(m.scenes[0].title, "The film");
});

test("time: the slot under the playhead, the edit points, the timecode, and a snap grid that follows the zoom", () => {
  const m = model();
  assert.equal(filmEditorShotAt(m.shots, 0), 0); assert.equal(filmEditorShotAt(m.shots, 4.99), 1); assert.equal(filmEditorShotAt(m.shots, 99), 4);
  assert.deepEqual(filmEditorCuts(m), [0, 2, 5, 9, 14, 16]);
  assert.equal(filmEditorTimecode(61 + 4 / FPS, FPS), "00:01:01:04");
  assert.deepEqual(filmEditorSnapGrid(30, 0.6, FPS), { seconds: 0.6, name: "beats" });
  assert.deepEqual(filmEditorSnapGrid(10, 0.6, FPS), { seconds: 2.4, name: "bars" });
  assert.deepEqual(filmEditorSnapGrid(2, 0.6, FPS), { seconds: 9.6, name: "4 bars" });
  assert.deepEqual(filmEditorSnapGrid(10, null, FPS), { seconds: 5, name: "5 s" });
  assert.deepEqual(filmEditorSnap(5.1, { grid: { seconds: 1, name: "seconds" }, cuts: [0, 5, 9], tolerance: 0.3 }), { seconds: 5, label: "Cut" });
  assert.deepEqual(filmEditorSnap(7.1, { grid: { seconds: 1, name: "seconds" }, cuts: [0, 5, 9], tolerance: 0.3 }), { seconds: 7, label: "Second" });
  assert.deepEqual(filmEditorSnap(7.5, { grid: { seconds: 1, name: "seconds" }, cuts: [0, 5, 9], tolerance: 0.3 }), { seconds: 7.5, label: null });
});

const LANES = [{ key: "s1", shots: [{ key: "a", seconds: 2 }, { key: "b", seconds: 3 }] }, { key: "s2", shots: [{ key: "c", seconds: 4 }] }, { key: "s3", shots: [{ key: "d", seconds: 5 }, { key: "e", seconds: 2 }] }];
test("a dragged shot lands in the scene under its middle, before the first shot whose middle is past it; a scene keeps one shot", () => {
  assert.deepEqual(filmEditorShotDrop(LANES, ["a"], 0.5), { scene: 0, index: 0, emptied: false });
  assert.deepEqual(filmEditorShotDrop(LANES, ["a"], 2), { scene: 0, index: 1, emptied: false }, "past b's middle, after b");
  assert.deepEqual(filmEditorShotDrop(LANES, ["a"], 6), { scene: 1, index: 1, emptied: false }, "across scenes: after c");
  assert.deepEqual(filmEditorShotDrop(LANES, ["c"], 1), { scene: 0, index: 0, emptied: true }, "c leaving would empty its scene");
  assert.deepEqual(filmEditorShotDrop(LANES, ["a"], 99), { scene: 2, index: 2, emptied: false }, "past the end: the last scene's end");
  assert.equal(filmEditorSceneDrop(LANES, "s1", 0), 0);
  assert.equal(filmEditorSceneDrop(LANES, "s1", 6), 1, "after s2");
  assert.equal(filmEditorSceneDrop(LANES, "s3", 0), 0);
});

const STRUCTURE = { fps: 24, targetFrames: null, units: [{ unitId: "u1", number: 1, timing: "proposed", frames: 0, divided: true, listed: true }, { unitId: "u2", number: 2, timing: "proposed", frames: 0, divided: false, listed: true }],
  scenes: [{ id: "u1-scene-1", unitId: "u1", title: "A", intention: "", shots: [{ key: "k1", frames: 48 }] }, { id: "u1-scene-2", unitId: "u1", title: "B", intention: "", shots: [{ key: "k2", frames: 48 }] },
    { id: "u2-scene-1", unitId: "u2", title: null, intention: "", shots: [{ key: "k3", frames: 48 }] }] };
test("with an editable plan a gesture is a plan draft: exactly the Board's own operations", () => {
  assert.deepEqual(filmEditorMoveDraft(STRUCTURE, "k1", "u1-scene-2", 1), { kind: "draft", ops: [{ op: "move-shot", shot: "k1", scene: "u1-scene-2", index: 1 }] });
  assert.equal(filmEditorMoveDraft(null, "k1", "u1-scene-2", 1).kind, "refused");
  assert.deepEqual(filmEditorSceneDraft(STRUCTURE, "u1-scene-1", 1), { kind: "draft", ops: [{ op: "move-scene", scene: "u1-scene-1", index: 1 }] });
  assert.match(filmEditorSceneDraft(STRUCTURE, "u1-scene-1", 2).reason, /only among the scenes of its part of the story/);
  assert.match(filmEditorSceneDraft(STRUCTURE, "u2-scene-1", 0).reason, /only scene of its part/);
  assert.match(filmEditorSceneDraft(STRUCTURE, "u1-scene-1", 0).reason, /back where it was/);
  assert.deepEqual(filmEditorHoldDraft(STRUCTURE, "k2", 3.04, { minFrames: 24, maxFrames: 385 }), { kind: "draft", ops: [{ op: "set-hold", shot: "k2", frames: 73 }] });
  assert.deepEqual(filmEditorHoldDraft(STRUCTURE, "k2", 0.2, { minFrames: 24, maxFrames: 385 }).ops, [{ op: "set-hold", shot: "k2", frames: 24 }], "never under a second");
  assert.match(filmEditorHoldDraft(null, null, 3, { minFrames: 24, maxFrames: 385 }).reason, /no plan to change/);
  assert.deepEqual(filmEditorSplit({ structure: STRUCTURE, key: "k1", shotId: "s1", seconds: 4, offset: 1.5, fps: 24 }), { kind: "draft", ops: [{ op: "split-shot", shot: "k1", frames: 36 }] });
  assert.match(filmEditorSplit({ structure: STRUCTURE, key: "k1", shotId: "s1", seconds: 4, offset: 0.5, fps: 24 }).reason, /at least a second on each side/);
});

test("with built Shots and no plan a gesture is a Shot order proposal: one move, or the whole order", () => {
  assert.deepEqual(filmEditorOrder(["a", "b", "c", "d"], ["a"], 2), ["b", "c", "a", "d"]);
  assert.deepEqual(filmEditorOrder(["a", "b", "c", "d"], ["d", "b"], 0), ["b", "d", "a", "c"], "a group keeps its film order");
  assert.deepEqual(filmEditorOrderRequest(["a", "b", "c", "d"], ["b", "c", "a", "d"]), { kind: "order", ops: [{ op: "move", shot: "a", index: 2 }] });
  assert.deepEqual(filmEditorOrderRequest(["a", "b", "c", "d"], ["b", "d", "a", "c"]), { kind: "order", ops: [{ op: "order", order: ["b", "d", "a", "c"] }] });
  assert.equal(filmEditorOrderRequest(["a", "b"], ["a", "b"]).kind, "refused");
  assert.deepEqual(filmEditorSplit({ structure: null, key: null, shotId: "s1", seconds: 5, offset: 2.004, fps: 24 }), { kind: "order", ops: [{ op: "split", shot: "s1", seconds: 2 }] });
});

test("a framing or camera change edits only that shot's frame or move in the accepted shot list, byte for byte elsewhere", () => {
  const content = { version: 1, plan: { version: 1, sceneId: "u1", shots: [
    { id: "s-1", title: "One", visual: { frame: { kind: "open", distance: "wide" }, motion: { subject: null, envStems: ["x"], move: "push-in", destination: "iron railings" }, words: "a" } },
    { id: "s-2", title: "Two", visual: { frame: { kind: "size", size: "close" }, motion: { subject: "she", envStems: [], move: "pull-back", destination: "the door" }, words: "b" } },
  ] }, preview: { runSeed: 3 } };
  assert.equal(filmEditorFramingOf(filmEditorShotVisual(content, "s-1").frame), null, "an open frame names none of the four sizes");
  assert.equal(filmEditorFramingOf(filmEditorShotVisual(content, "s-2").frame), "close");
  const framed = filmEditorShotsWith(content, "s-1", { framing: "medium" });
  assert.deepEqual(framed.plan.shots[0].visual.frame, { kind: "size", size: "medium" });
  assert.deepEqual(framed.plan.shots[0].visual.motion, content.plan.shots[0].visual.motion);
  assert.deepEqual(framed.plan.shots[1], content.plan.shots[1]);
  assert.deepEqual(framed.preview, content.preview);
  const moved = filmEditorShotsWith(content, "s-2", { move: "push-in" });
  assert.deepEqual(moved.plan.shots[1].visual.motion, { subject: "she", envStems: [], move: "push-in", destination: "the door" }, "the destination, furniture the picture shows, is kept");
  assert.equal(filmEditorShotsWith(content, "missing", { move: "push-in" }), null);
});
