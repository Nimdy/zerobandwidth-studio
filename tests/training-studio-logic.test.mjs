/**
 * THE TRAIN TAB'S PURE READINGS (Training Studio slice 2, issue #181): the
 * loss smoothing, the strip's columns, the Pool's columns, the status line
 * and its costed buttons, the coverage board and its advisories, the
 * difference heat, the keys and the address. Every one reads records it is
 * handed and invents nothing.
 *
 * What is held (each break-tested by hand 2026-09-28, seen red, restored):
 *   1. the smoothing is causal: the value at step n does not move when later
 *      steps land (a centred average in causalEma: red); the band is trailing;
 *      two step-time clusters split only when they do not overlap;
 *   2. the strip draws only recorded previews, newest per cell, a hard cut
 *      between columns: no cell is ever anything but a samples.jsonl row or
 *      empty; planned columns carry an estimated time; a settled run's
 *      undrawn columns say why;
 *   3. the Pool: UNATTRIBUTED is MemTotal - MemAvailable - trainer CUDA,
 *      never negative (an overlap is an OPEN second instead), and the RSS is
 *      never part of a band (adding it to unattributed: red);
 *   4. the status line: a refusal offers NO button (giving it "resume":
 *      red); a checkpoint stop names its step and says it loses nothing; Stop
 *      now names the steps it loses; a queued run offers only Cancel;
 *   5. the coverage board counts tags, worlds by lineage root and kinds; the
 *      gaps are facts; "check the hands" only for a human; a near-duplicate
 *      and a judging world in the train role are advisories, never refusals;
 *   6. the difference heat greys what is under the floor and says the mean;
 *   7. NO KEY STARTS, STOPS, RESUMES OR DEVELOPS, on any surface, with or
 *      without Shift (mapping "s" to a stop: red);
 *   8. the address keeps only well-formed values.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { causalEma, trailingBand, inferStepClusters, nextHalfLife } = await import("@/lib/training/training-smoothing");
const { stripColumns, latestDrawnColumn } = await import("@/lib/training/training-strip");
const { trainingPoolColumns, leastAvailable } = await import("@/lib/training/training-pool-columns");
const { trainStatus, stopNowWords, stopAtCheckpointWords } = await import("@/lib/training/training-studio-status");
const { coverageBoard, coverageGaps, itemAdvisories, readinessFacts, itemMatches } = await import("@/lib/training/training-coverage");
const { differenceHeat } = await import("@/lib/training/training-difference");
const { trainKeyAction, TRAIN_KEY_ACTIONS, isHoldKey } = await import("@/lib/training/train-keys");
const { parseTrainLink, trainHref } = await import("@/lib/training/train-link");
const { lintTrainingCaption } = await import("@/lib/training/training-contract");
const { PREVIEW_HOUSE } = await import("@/lib/training/training-preview-plan");

/* ------------------------------------------------------------ 1. smoothing */

test("the smoothed loss is causal: a point never moves when later steps land, and the band trails", () => {
  const points = Array.from({ length: 200 }, (_, index) => ({ step: index + 1, loss: 0.3 + 0.2 * Math.sin(index / 7) + (index % 5) * 0.01 }));
  const whole = causalEma(points, 25);
  for (const cut of [10, 60, 150]) {
    const early = causalEma(points.slice(0, cut), 25);
    assert.deepEqual(early, whole.slice(0, cut), `the first ${cut} values are the same with or without what came after`);
  }
  const band = trailingBand(points, 50);
  assert.deepEqual(trailingBand(points.slice(0, 80), 50), band.slice(0, 80), "the band at a step reads only steps at or before it");
  assert.deepEqual(causalEma(points, null), points.map((point) => point.loss), "off draws the raw values");
  assert.equal(nextHalfLife(100), null);
  assert.equal(nextHalfLife(null), 10);
  /* Debiased: a constant stays itself from the first step. */
  assert.ok(causalEma([{ step: 1, loss: 0.5 }, { step: 2, loss: 0.5 }], 25).every((value) => Math.abs(value - 0.5) < 1e-12));
});

test("step-time clusters split only when they are clearly apart, and say they are inferred", () => {
  const mixed = [4.1, 39.6, 4.0, 40.2, 3.9, 41.0, 4.2, 38.9];
  const split = inferStepClusters(mixed);
  assert.equal(split.split, true);
  assert.deepEqual(split.labels, [0, 1, 0, 1, 0, 1, 0, 1]);
  assert.match(split.note, /inferred from step time; ai-toolkit does not log which bucket/);
  const one = inferStepClusters([18, 19, 21, 17.5, 20]);
  assert.equal(one.split, false);
  const overlapping = inferStepClusters([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.equal(overlapping.split, false, "overlapping clusters fall back to one line");
});

/* ------------------------------------------------------------ 2. the strip */

const PLAN = { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: [0, 1].map((index) => ({ index, prompt: `bndw in world ${index}`, seed: 424242, label: `w${index}`, purpose: "held-out", source: "typed" })) };
const sample = (step, index, launchId = "L1", sha = `${step}-${index}-${launchId}`) => ({ launchId, step, index, file: `1__${String(step).padStart(9, "0")}_${index}.png`, sha256: sha.padEnd(64, "0"), bytes: 1, width: 960, height: 544, frames: 1, renderS: 130, renderBasis: "bar", t: 0, at: "2026-09-28T00:00:00Z" });

test("the strip draws only recorded previews, newest per cell, and plans the rest with an estimated time", () => {
  const samples = [sample(0, 0), sample(0, 1), sample(100, 0), sample(100, 1), sample(200, 0), sample(100, 0, "L2", "newer")];
  const eta = { parts: { steps: { pointS: 800 }, previews: { pointS: 1000 }, saves: { pointS: 10 }, load: { pointS: 0 } } };
  const columns = stripColumns({ plan: PLAN, recipe: { steps: 1000, checkpointEvery: 100 }, samples, live: true, step: 212, activity: { kind: "previewing", step: 200, k: 1, n: 2, t: 0 }, eta, nowMs: Date.parse("2026-09-28T10:00:00Z") });
  assert.deepEqual(columns.map((column) => column.step), [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  assert.deepEqual(columns.map((column) => column.state).slice(0, 4), ["drawn", "drawn", "drawing", "planned"]);
  assert.equal(columns[1].cells[0].sha256, "newer".padEnd(64, "0"), "the newest recorded preview for a (step, cell)");
  for (const column of columns) for (const cell of column.cells) assert.ok(cell === null || samples.includes(cell), "a cell is a recorded row or empty: never a blend");
  assert.ok(columns[3].plannedAt && Date.parse(columns[3].plannedAt) > Date.parse("2026-09-28T10:00:00Z"), "a planned column carries when it is estimated to land");
  assert.equal(latestDrawnColumn(columns), 2);
  const settled = stripColumns({ plan: PLAN, recipe: { steps: 1000, checkpointEvery: 100 }, samples, live: false, step: 212, activity: null, eta: null, nowMs: 0, settledNote: "not drawn: the run stopped at 212" });
  assert.equal(settled[3].state, "not-drawn");
  assert.equal(settled[3].note, "not drawn: the run stopped at 212");
  assert.equal(settled[2].note, "1 of 2 drawn; the run went on before the rest");
  assert.deepEqual(stripColumns({ plan: { ...PLAN, density: "off" }, recipe: { steps: 1000, checkpointEvery: 100 }, samples, live: false, step: 0, activity: null, eta: null, nowMs: 0 }), [], "no previews, no strip");
});

/* ------------------------------------------------------------ 3. the Pool */

test("the Pool: unattributed is MemTotal less MemAvailable less the trainer's CUDA, an overlap is an open second, and RSS is never a band", () => {
  const memory = [
    { at: "2026-09-28T00:00:00.000Z", launchId: "L1", memTotalMiB: 124_620, memAvailableMiB: 47_000, swapFreeMiB: 15_900, swapTotalMiB: 16_384, rssMiB: 103_000, samples: 1 },
    { at: "2026-09-28T00:00:02.000Z", launchId: "L1", memTotalMiB: 124_620, memAvailableMiB: 100_000, swapFreeMiB: 16_384, swapTotalMiB: 16_384, rssMiB: 60_000, samples: 1 },
    { at: "2026-09-28T00:00:09.000Z", launchId: "L1", memTotalMiB: null, memAvailableMiB: 40_000, swapFreeMiB: null, swapTotalMiB: null, rssMiB: 1, samples: 1 },
  ];
  const nvsmi = [
    { at: "2026-09-28T00:00:00.400Z", launchId: "L1", trainerUsedMiB: 41_000, gpuUtilPct: 97, gpuTempC: 60, gpuPowerW: 100, error: null, samples: 1 },
    { at: "2026-09-28T00:00:02.200Z", launchId: "L1", trainerUsedMiB: 41_000, gpuUtilPct: 97, gpuTempC: 60, gpuPowerW: 100, error: null, samples: 1 },
  ];
  const [closed, open, noTotal] = trainingPoolColumns(memory, nvsmi);
  assert.equal(closed.state, "closed");
  assert.equal(closed.unattributedMiB, 124_620 - 47_000 - 41_000);
  assert.equal(closed.swapUsedMiB, 484);
  assert.equal(closed.rssMiB, 103_000, "RSS is carried as its own line value");
  assert.equal(open.state, "open", "the trainer's CUDA passes what the kernel says is used");
  assert.equal(open.overlapMiB, 41_000 - (124_620 - 100_000));
  assert.equal(open.unattributedMiB, null);
  assert.equal(noTotal.state, "no-total");
  assert.equal(noTotal.trainerCudaMiB, null, "no nvidia-smi sample within 5 s: not read, never carried over");
  assert.deepEqual(leastAvailable([closed, open, noTotal]), { mib: 40_000, tMs: Date.parse("2026-09-28T00:00:09.000Z") });
});

/* ------------------------------------------------------------ 4. the status line */

const NOW = Date.parse("2026-09-28T10:00:00Z");
const estimate = (pointS, parts = {}) => ({ label: "estimate", basis: "this-run", pointS, lowS: pointS * 0.9, highS: pointS * 1.1, finishAt: new Date(NOW + pointS * 1000).toISOString(), lowAt: new Date(NOW + pointS * 900).toISOString(), highAt: new Date(NOW + pointS * 1100).toISOString(), arithmetic: "x", basisWords: "y", parts: { steps: { pointS: parts.steps ?? pointS, lowS: 0, highS: 0, words: "" }, previews: { pointS: parts.previews ?? 0, lowS: 0, highS: 0, words: "" }, saves: { pointS: 0, lowS: 0, highS: 0, words: "" }, load: { pointS: 0, lowS: 0, highS: 0, words: "" } }, target: { step: 1000, includePreviews: true } });
const now = (kind, extra = {}) => ({ kind, step: 412, maxSteps: 1000, k: null, n: null, sub: null, stopMode: null, sentence: null, ...extra });
const base = { maxSteps: 1000, eta: null, stops: { atCheckpoint: null, now: null }, ahead: { count: 0, seconds: null }, lastCheckpoint: 400, reached: 412, wallS: null, checkpoints: 4, nowMs: NOW, resumeEstimate: null };

test("the status line: a refusal is shown verbatim with no button, and every GPU button says what it costs", () => {
  const sentence = "Refused before anything was started. The pool has 61.3 GiB available after ComfyUI was emptied and the planner released, and a 121-frame run needs 86 GiB. Nothing was started.";
  const refused = trainStatus({ ...base, now: now("refused", { sentence }) });
  assert.deepEqual(refused.buttons, [], "after a guardian refusal nothing is offered: Start again is the ordinary Start");
  assert.ok(refused.detail.startsWith(sentence), "the refusal in the Cockpit's own words");
  assert.match(refused.detail, /Start again is the ordinary Start, pressed by you\.$/);
  // A refused RESUME: the run keeps its checkpoints, so the ordinary action is Resume (the artist's press, behind its confirm), never a new Start.
  const refusedResume = trainStatus({ ...base, now: now("refused", { sentence }), refusedResume: true });
  assert.deepEqual(refusedResume.buttons, ["resume"]);
  assert.equal(refusedResume.labels.resume, "Resume from 400");
  assert.ok(refusedResume.detail.startsWith(sentence));
  assert.match(refusedResume.detail, /Nothing re-admits it on its own; the ordinary action is Resume, pressed by you, from checkpoint 400\.$/);

  const training = trainStatus({ ...base, now: now("training"), eta: estimate(15_000), stops: { atCheckpoint: { step: 500, estimate: estimate(2_460, { steps: 1_740, previews: 720 }) }, now: { lastCheckpoint: 400, fromStep: 401, toStep: 412, steps: 12, seconds: 470 } } });
  assert.deepEqual(training.buttons, ["stop-checkpoint", "stop-now"]);
  assert.match(training.labels["stop-checkpoint"], /^Stop after 500 · ≈41 m \(29 m to the save \+ ≈12 m of its previews\) · loses nothing$/);
  assert.equal(training.labels["stop-now"], "Stop now… · loses steps 401–412");
  assert.match(training.stopNowCost, /Loses steps 401–412 \(12 steps, ≈8 m of GPU\)\. ai-toolkit saves nothing on interrupt; checkpoint 400 is kept/);
  assert.match(training.detail, /step 412 of 1,000 · 41% · done ≈\d\d:\d\d \(\d\d:\d\d–\d\d:\d\d\) estimate/);

  assert.deepEqual(trainStatus({ ...base, now: now("queued"), ahead: { count: 2, seconds: 600 } }).buttons, ["cancel"]);
  assert.match(trainStatus({ ...base, now: now("queued"), ahead: { count: 2, seconds: 600 } }).detail, /2 ahead \(≈10 m, Lab medians\)/);
  assert.deepEqual(trainStatus({ ...base, now: now("stopping", { stopMode: "checkpoint" }), stops: training.stops ?? { atCheckpoint: null, now: null } }).buttons, ["stop-now"], "stopping: only Stop now instead");
  assert.deepEqual(trainStatus({ ...base, now: now("done") }).buttons, []);
  const stopped = trainStatus({ ...base, now: now("stopped"), resumeEstimate: estimate(21_000) });
  assert.deepEqual(stopped.buttons, ["resume"]);
  assert.match(stopped.labels.resume, /^Resume from 400 · ≈5 h 50 m \(estimate\)$/);
  assert.match(trainStatus({ ...base, now: now("failed"), lastCheckpoint: null }).labels.resume, /no checkpoint kept: starts again from step 0/);
  assert.equal(stopNowWords(null).label, "Stop now… · nothing to lose yet");
  assert.equal(stopAtCheckpointWords(null), null);
});

/* ------------------------------------------------------------ 5. coverage */

function item(position, { role = "train", kind = "take-frame", runId = `run-${position}`, frame = 10, bytes = `b${position}`, caption = "bndw on a roof", tags = {}, root = "root-a", madeBy = "ltx-carried" } = {}) {
  return {
    itemId: `item-${position}`, position, kind, role, caption, droppedReason: null, why: null, tags,
    source: { runId, takeSha256: "t", frame, width: 960, height: 544 },
    bytesSha256: bytes.padEnd(64, "0"), byteLength: 1, extension: "png",
    lint: lintTrainingCaption(caption, "bndw"),
    lineage: { rootRunId: root, rootPrompt: `world ${root}`, chain: [{ runId: root, mode: "t2v", packageId: "p", seed: 1 }], kleinInChain: madeBy === "ltx-carried", madeBy, derivedAt: "x" },
    createdAt: "x", updatedAt: "x",
  };
}

test("the coverage board counts tags, worlds by lineage root and kinds; gaps are facts; advisories never refuse", () => {
  const items = [
    item(1, { tags: { angle: { value: "front", by: "owner" }, framing: { value: "full", by: "owner" }, light: ["night"] } }),
    item(2, { tags: { angle: { value: "profile-left", by: "instrument" } }, root: "root-a", runId: "run-1", frame: 30 }),
    item(3, { kind: "take-clip", root: "root-b", madeBy: "ltx-drawn", caption: "a woman walks" }),
    item(4, { role: "held-out", root: "root-c" }),
    item(5, { role: "dropped", root: "root-a" }),
  ];
  const board = coverageBoard(items);
  assert.equal(board.angle.counts.front, 1);
  assert.equal(board.angle.counts["profile-left"], 1);
  assert.equal(board.angle.proposed, 1, "an instrument's proposal is counted as proposed, not confirmed");
  assert.equal(board.angle.untagged, 2, "the dropped item is not counted");
  assert.deepEqual(board.worlds.map((world) => [world.key, world.count]), [["root-a", 2], ["root-b", 1], ["root-c", 1]]);
  assert.equal(board.worlds[0].flagged, true, "a world past 25% of four kept items is flagged");
  assert.deepEqual(board.kinds, { stills: 3, clips: 1 });
  assert.deepEqual(board.madeBy, { carried: 3, drawn: 1, canvas: 0, unknown: 0 });
  const gaps = coverageGaps(board);
  assert.ok(gaps.includes("no back view") && gaps.includes("no wide") && gaps.some((gap) => /world root-a is 50%/.test(gap)), gaps.join(" · "));
  const context = { items, trigger: "bndw", embodiment: "human", judgingRoots: new Set(["root-b"]) };
  const two = itemAdvisories(items[1], context).map((entry) => entry.kind);
  assert.ok(two.includes("hands") && two.includes("near-duplicate") && two.includes("world-share"), two.join(","));
  const three = itemAdvisories(items[2], context).map((entry) => entry.kind);
  assert.ok(three.includes("judging-world") && three.includes("trigger-missing"), three.join(","));
  assert.ok(!itemAdvisories(items[0], { ...context, embodiment: "light-being" }).some((entry) => entry.kind === "hands"), "no hands advisory for a being of light");
  const facts = readinessFacts(items, "bndw", 1000);
  assert.deepEqual([facts.kept, facts.train, facts.heldOut, facts.trainWithTrigger, Math.round(facts.seenEach)], [4, 3, 1, 2, 333]);
  assert.equal(items.filter((entry) => itemMatches(entry, { axis: "world", value: "root-a" })).length, 3);
});

/* ------------------------------------------------------------ 6. the difference */

test("the difference heat is |a - b| per pixel, greys what is under the floor, and says the mean", () => {
  const a = new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255]);
  const b = new Uint8ClampedArray([0, 0, 0, 255, 160, 160, 160, 255]);
  const noFloor = differenceHeat(a, b, 2, 1, null);
  assert.equal(noFloor.mean, 30);
  assert.equal(noFloor.changedShare, 0.5);
  const floored = differenceHeat(a, b, 2, 1, 80);
  assert.equal(floored.changedShare, 0, "60 is within an 80 floor: drawn grey");
  assert.equal(floored.heat[4], floored.heat[5], "a greyed pixel is grey");
  assert.throws(() => differenceHeat(a, new Uint8ClampedArray(4), 2, 1, null), /not the same size/);
});

/* ------------------------------------------------------------ 7. the keys */

const ADMITTING = /start|stop|resume|develop|render|admit|train-run|cancel/i;
const KEYS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789?/,.;'[]-=`", " ", "Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "F5"];

test("no key, with or without Shift, on any Train surface, starts, stops, resumes or develops", () => {
  for (const surface of ["run", "set"]) {
    for (const key of KEYS) {
      for (const shiftKey of [false, true]) {
        const action = trainKeyAction({ key, shiftKey, target: null }, surface);
        if (!action) continue;
        assert.ok(TRAIN_KEY_ACTIONS[surface].includes(action.kind), `${surface} ${JSON.stringify(key)} -> ${action.kind} is a listed action`);
        assert.doesNotMatch(action.kind, ADMITTING, `${surface} ${JSON.stringify(key)} -> ${action.kind}`);
      }
    }
  }
  for (const surface of ["run", "set"]) for (const kind of TRAIN_KEY_ACTIONS[surface]) assert.doesNotMatch(kind, ADMITTING);
  assert.equal(trainKeyAction({ key: "b", target: { tagName: "TEXTAREA" } }, "run"), null, "a text field keeps every key");
  assert.equal(trainKeyAction({ key: " ", target: { tagName: "BUTTON" } }, "run"), null, "a focused button keeps Space");
  assert.equal(trainKeyAction({ key: "d", ctrlKey: true, target: null }, "run"), null, "a modifier is the browser's");
  assert.deepEqual(trainKeyAction({ key: "d", target: null }, "run"), { kind: "difference" });
  assert.deepEqual(trainKeyAction({ key: "d", target: null }, "set"), { kind: "role", role: "dropped" }, "on the Set, d drops (the write is still Save)");
  assert.equal(isHoldKey("B"), "hold-before");
});

/* ------------------------------------------------------------ 8. the address */

test("the Train address keeps only well-formed values and round-trips", () => {
  const subject = "1ccb94f6-38ce-413e-b65c-d61b46248e0a";
  const run = "761e43b9-86da-4e28-8b9d-48f8a0f04ef3";
  const link = parseTrainLink({ subject, stop: "run", run, step: "400", cell: "2" });
  assert.deepEqual(link, { subject, stop: "run", run, step: 400, cell: 2 });
  assert.equal(trainHref(link), `/rnd?tab=train&subject=${subject}&stop=run&run=${run}&step=400&cell=2`);
  assert.deepEqual(parseTrainLink({ subject: "../x", stop: "delete", run: "x", step: "-1", cell: "9999" }), { subject: null, stop: null, run: null, step: null, cell: null });
});

/* ------------------------------------------------------------ 9. what Stop now loses */

test("a step whose interval held the last checkpoint's save or previews is a pause, not a slow step", async () => {
  const { rowHeldPause } = await import("@/lib/training/training-live");
  const events = [{ launchId: "L1", seq: 1, t: 100, at: "x", kind: "samples-done", step: 400 }, { launchId: "L2", seq: 2, t: 205, at: "x", kind: "save-done", step: 500 }];
  assert.equal(rowHeldPause({ launchId: "L1", t: 110, at: "x", step: 401, loss: 0.3, lr: 1e-4, dt: 700 }, events), true, "step 401 waited on checkpoint 400's previews, which are kept");
  assert.equal(rowHeldPause({ launchId: "L1", t: 150, at: "x", step: 402, loss: 0.3, lr: 1e-4, dt: 40 }, events), false);
  assert.equal(rowHeldPause({ launchId: "L1", t: 210, at: "x", step: 403, loss: 0.3, lr: 1e-4, dt: 40 }, events), false, "another launch's event is not this launch's pause");
  assert.equal(rowHeldPause({ launchId: "L1", t: 1, at: "x", step: 1, loss: 0.3, lr: 1e-4, dt: null }, events), false);
});
