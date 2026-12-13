/**
 * THE FILM AS LANES (P9, spec §6.3): the dock's own slots read one row per stage, never a second order.
 *
 * Held here, pure: each shot's Board, Still, Clip and Cut cells say done, missing, a sketch to redraw, failed, queued with
 * its place in the GPU's line (the ledger's oldest-first order, running rows and CPU passes not counted), on the GPU now,
 * a new take over one the shot still holds, a cut playing an earlier take than the shot's own, or a planned shot not built;
 * the GPU line names this film's stills and clips in flight with this machine's measured time (or says it is unmeasured,
 * or says nothing about time before the times are read) and the other jobs on the line.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkShot, ref } from "./helpers.mjs";
import { filmTimeline } from "@/lib/projects/film-timeline";
import { filmDock } from "@/lib/projects/film-dock";
import { filmLanePlaces, filmLanes } from "@/lib/projects/film-lanes";
import { UNMEASURED_TIME } from "@/lib/projects/render-cost";

const panel = (id, order, art = true) => ({ id, order, sceneNumber: 1, beat: `Beat ${id}`, holdSeconds: 4, art: art ? { ref: ref(`${id}.png`, "sketch"), runId: "r" } : null, renderError: null });
const panels = [panel("p1", 0), panel("p2", 1), panel("p3", 2), panel("p4", 3, false), panel("p5", 4), panel("p6", 5)];
const shot = (n, fields) => ({ ...mkShot({ id: `s${n}`, index: n, label: `Shot ${n}`, status: "completed", stage: "done", ...fields }), storyboardPanelId: `p${n}`, ...fields });
const SHOTS = [
  shot(1, { keyframe: ref("s1.png", "kf"), clip: ref("s1.mp4", "video"), clipRunId: "c1" }),
  shot(2, { keyframe: ref("s2.png", "kf"), status: "queued", stage: "clip", promptId: "r2" }),
  shot(3, { status: "rendering", stage: "keyframe", promptId: "r3" }),
  shot(4, { keyframe: ref("s4.png", "kf"), status: "failed", stage: "failed" }),
  shot(5, { keyframe: ref("s5.png", "kf"), clip: ref("s5-new.mp4", "video"), clipRunId: "c5b", status: "queued", stage: "keyframe", promptId: "r5" }),
];
const source = (id, shotId, filename, clipRunId) => ({ id, kind: "video", shotId, label: id, hasAudio: false, ref: ref(filename, "video"), clipRunId, sha256: "f".repeat(64), byteLength: 1, frameCount: 24, fpsNumerator: 24, fpsDenominator: 1 });
const SEQUENCE = { sources: [source("a", "s1", "s1.mp4", "c1"), source("b", "s5", "s5-old.mp4", "c5a")], instances: [{ sourceId: "a" }, { sourceId: "b" }] };
const QUEUE = [
  { jobId: "r3", kind: "workflow package", status: "running", createdAt: "2026-11-18T10:00:00.000Z", jobClass: "gpu" },
  { jobId: "x1", kind: "render clip", status: "queued", createdAt: "2026-11-18T10:01:00.000Z", jobClass: "gpu" },
  { jobId: "plan", kind: "planning pass", status: "queued", createdAt: "2026-11-18T09:00:00.000Z", jobClass: "cpu" },
  { jobId: "ladder", kind: "lab ladder", status: "running", createdAt: "2026-11-18T09:30:00.000Z", jobClass: "gpu" },
  { jobId: "r2", kind: "render clip", status: "queued", createdAt: "2026-11-18T10:02:00.000Z", jobClass: "gpu" },
  { jobId: "r5", kind: "workflow package", status: "queued", createdAt: "2026-11-18T10:03:00.000Z", jobClass: "gpu" },
];
const ACTIVE = [{ shotId: "s2", stage: "clip", status: "queued", runId: "r2" }, { shotId: "s3", stage: "keyframe", status: "running", runId: "r3" }, { shotId: "s5", stage: "keyframe", status: "queued", runId: "r5" }];
const MEASURED = { still: { seconds: 120, count: 3 }, clip: { seconds: 240, count: 2 } };
function lanes(fields = {}) {
  const timeline = filmTimeline({ preview: null, panels, shots: SHOTS, sequence: SEQUENCE, staleSketchPanelIds: ["p2"] });
  const dock = filmDock({ timeline, shots: SHOTS, panels, lens: "still", sequence: SEQUENCE });
  return filmLanes({ dock, sequence: SEQUENCE, queue: QUEUE, active: ACTIVE, measured: MEASURED, ...fields });
}
const states = (reading, stage) => reading.slots.map((slot) => slot.cells[stage].state);

test("a place in the GPU's line is the ledger's oldest-first order of queued rows; running rows and CPU passes are not in line", () => {
  assert.deepEqual([...filmLanePlaces(QUEUE)], [["x1", 1], ["r2", 2], ["r5", 3]]);
  assert.deepEqual([...filmLanePlaces(null)], []);
});

test("each stage's row says where every shot stands, in the dock's own order and times", () => {
  const reading = lanes();
  assert.deepEqual(reading.slots.map((slot) => [slot.number, slot.shot?.id ?? null, slot.startSeconds, slot.seconds]),
    [[1, "s1", 0, 4], [2, "s2", 4, 4], [3, "s3", 8, 4], [4, "s4", 12, 4], [5, "s5", 16, 4], [6, null, 20, 4]], "one slot per panel, sized by its hold");
  assert.deepEqual(states(reading, "board"), ["done", "redraw", "done", "missing", "done", "done"]);
  assert.deepEqual(states(reading, "still"), ["done", "done", "rendering", "done", "queued", "unbuilt"]);
  assert.deepEqual(states(reading, "clip"), ["done", "queued", "missing", "failed", "done", "unbuilt"]);
  assert.deepEqual(states(reading, "cut"), ["done", "missing", "missing", "missing", "older", "unbuilt"]);
  const [s1, s2, s3, , s5] = reading.slots;
  assert.equal(s2.cells.clip.place, 2); assert.equal(s2.cells.clip.words, "clip · 2nd in line");
  assert.equal(s3.cells.still.words, "still · on the GPU now");
  assert.equal(s3.cells.clip.words, "clip · needs its still first");
  assert.equal(s5.cells.still.place, 3);
  assert.equal(s5.cells.still.words, "still · 3rd in line (a new take; the shot keeps its still until it lands)");
  assert.deepEqual(s5.cells.still.picture, ref("s5.png", "kf"), "the still it holds is shown under its new take");
  assert.equal(s5.cells.cut.words, "in the cut · an earlier take than the shot's own");
  assert.deepEqual(s1.cells.board.picture, ref("p1.png", "sketch"));
  assert.equal(reading.slots[5].cells.still.words, "still · not built yet: Board builds the shot");
});

test("the GPU line names this film's work in flight with this machine's measured time, and the rest of the line", () => {
  assert.equal(lanes().gpu.line, "GPU · 2 stills and 1 clip of this film in line · about 8 min · 1 other job on the GPU's line");
  assert.deepEqual(lanes().ribbonGpu, [{ stills: 2, clips: 1 }]);
  assert.equal(lanes({ measured: { still: MEASURED.still, clip: null } }).gpu.line, `GPU · 2 stills and 1 clip of this film in line · ${UNMEASURED_TIME} · 1 other job on the GPU's line`);
  assert.equal(lanes({ measured: undefined }).gpu.line, "GPU · 2 stills and 1 clip of this film in line · 1 other job on the GPU's line", "nothing about time before the times are read");
  const idle = lanes({ active: [], queue: [] });
  assert.equal(idle.gpu.line, "GPU · 2 stills and 1 clip of this film in line · about 8 min", "a shot's own word for its render still counts it");
  const quiet = filmLanes({ dock: filmDock({ timeline: null, shots: [shot(1, {})], lens: "still" }), queue: [QUEUE[1]], active: [], measured: MEASURED });
  assert.equal(quiet.gpu.line, "GPU · nothing of this film is in line · 1 other job on the GPU's line");
  assert.equal(filmLanes({ dock: filmDock({ timeline: null, shots: [shot(1, {})], lens: "still" }), queue: [], active: [] }).gpu.line, "GPU · nothing of this film is in line · the line is empty");
});
