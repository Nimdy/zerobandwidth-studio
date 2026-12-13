/**
 * THE DEVELOP SCRIPT AND THE ONE CLOCK (Visualize plan, steps 1 and 4).
 *
 * Held here, on the House two-stage graph and projections of flight records
 * built by the flight recorder's own `projectLabFlightSpans`:
 *   1. every beat boundary IS a span boundary, and shifting a span moves its
 *      beat;
 *   2. recorded steps are drawn at their recorded times; a record without
 *      steps says `illustrative timing` and spaces them evenly; no record at
 *      all says `no timeline recorded`;
 *   3. σ at a moment is the step's own two ladder values, never a value
 *      between them; stage 2 re-enters at 0.85, slab 0 held at 0.3 then 0;
 *      a stage's first step says it holds the model load; the split, the
 *      settle and the fold run across their own beats; a computed ladder has
 *      no σ to show;
 *   3b. with no timeline the beats are schematic, fitted to the receipt's
 *      ComfyUI window where it has one;
 *   3c. the clock HOLDS the split and the fold for their least shown time,
 *      at the compression everywhere else, and says so while it holds;
 *   4. the clock advances by TIME: one second at 60 Hz and at 120 Hz is the
 *      same moment, a hidden tab's long gap is clamped, MAKE hands over to
 *      PLAY and PLAY follows the video's own presented frames;
 *   5. React's snapshot changes only on a coarse change, never per frame;
 *   6. the deep link names one moment of that clock.
 *
 * Break-tested 2026-09-27, each mutation made and reverted by hand:
 *   - the stage beat starting at the sampler's first STEP instead of its span
 *     fails tests 1 and 3;
 *   - accepting a partial step record as recorded fails test 2;
 *   - stage 2 starting from σ 0 (no re-noise) fails test 3;
 *   - the clock adding a fixed 16 ms per tick instead of the elapsed time
 *     fails test 4 (120 Hz reaches twice as far), and so does dropping the
 *     100 ms clamp;
 *   - publishing a new snapshot object on every tick fails test 5.
 * Break-tested 2026-09-27 (review fixes), each made and reverted:
 *   - interpolating σ inside a step again (the state's σ_from gliding toward
 *     σ_to) fails test 3 at "only ladder values";
 *   - dropping the receipt window from the schematic fails test 3b;
 *   - the clock ignoring its holds (rateAt always the compression) fails 3c:
 *     the split and the fold pass in less than their least shown time.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { benchModelFromReceipt } = await import("@/lib/lab/viz/bench-model");
const { projectLabFlightSpans } = await import("@/lib/lab/viz/flight-spans");
const { developScript, developStateAt, developCompression, developHolds, DEVELOP_HOLD_MS } = await import("@/lib/lab/viz/develop-script");
const { BenchClock, BENCH_CLOCK_MAX_STEP_MS, parseBenchMoment, formatBenchMoment } = await import("@/lib/lab/viz/bench-clock");
const { parseVisualizeLink, visualizeHref } = await import("@/lib/lab/viz/viz-link");

const template = (name) => JSON.parse(readFileSync(`templates/${name}.json`, "utf8"));
const receiptOf = (graph) => ({
  status: "available", runId: "fixture", run: null, evidenceEpoch: null, history: [], artifacts: { inputs: [], outputs: [] }, unavailableReason: null, message: null,
  links: { "executed-graph": { state: "present", latestEvent: { payload: { graph, graphSha256: "f".repeat(64) } } } },
});
const HOUSE = template("ltx25-lab-i2v-two-stage");
const MODEL = benchModelFromReceipt(receiptOf(HOUSE));

/*
 * A flight record in ComfyUI's own order: node, duration, [load, steps].
 * Setup 30 s, stage 1 100 s (20 s load, 8 steps of 10 s), upsampler 8 s,
 * stage 2 60 s (6 s load, 3 steps of 18 s), decode 40 s, save 3 s.
 */
function record({ steps = true, shift = {} } = {}) {
  const order = [
    ["1000", 400], ["1004", 1600], ["1017", 3000], ["1005", 500], ["1007", 24000], ["1008", 500],
    ["1023", 100_000, [20_000, 8]], ["1026", 20], ["1104", 1000], ["1105", 6980], ["1107", 20],
    ["1111", 60_000, [6_000, 3]], ["1112", 20], ["1030", 40_000], ["1028", 1000], ["1029", 500], ["1001", 2500],
  ].map(([node, ms, s]) => [node, ms + (shift[node] ?? 0), s]);
  const t0 = 1_000_000;
  const events = [{ tMs: t0, type: "execution_start", nodeId: null, value: null, max: null, payload: {} }];
  let clock = t0 + 10;
  for (const [nodeId, ms, s] of order) {
    events.push({ tMs: clock, type: "executing", nodeId, value: null, max: null, payload: {} });
    if (s && steps) {
      const [load, count] = s;
      for (let step = 1; step <= count; step += 1) events.push({ tMs: clock + load + ((ms - load) / count) * step - 5, type: "progress", nodeId, value: step, max: count, payload: {} });
    }
    clock += ms;
  }
  events.push({ tMs: clock, type: "execution_success", nodeId: null, value: null, max: null, payload: {} });
  const projection = projectLabFlightSpans(events);
  return { ...projection, spans: projection.spans.map((span) => ({ ...span, classType: HOUSE[span.nodeId]?.class_type ?? null })) };
}

const span = (projection, nodeId) => projection.spans.find((entry) => entry.nodeId === nodeId);

test("every beat boundary is a span boundary, and shifting a span moves its beat", () => {
  const flight = record();
  const script = developScript(MODEL, flight);
  assert.equal(script.timing, "recorded");
  assert.equal(script.totalMs, flight.endMs);
  const beat = (id, stage = null) => script.beats.find((entry) => entry.id === id && (stage === null || entry.stage === stage));
  assert.deepEqual(script.beats.map((entry) => entry.id), ["setup", "stage", "upsample", "stage", "decode", "save"]);
  assert.equal(beat("setup").startMs, 0);
  assert.equal(beat("setup").endMs, span(flight, "1023").startMs);
  assert.deepEqual([beat("stage", 1).startMs, beat("stage", 1).endMs], [span(flight, "1023").startMs, span(flight, "1023").endMs]);
  assert.deepEqual([beat("upsample").startMs, beat("upsample").endMs], [span(flight, "1023").endMs, span(flight, "1111").startMs]);
  assert.deepEqual([beat("stage", 2).startMs, beat("stage", 2).endMs], [span(flight, "1111").startMs, span(flight, "1111").endMs]);
  assert.deepEqual([beat("decode").startMs, beat("decode").endMs], [span(flight, "1111").endMs, span(flight, "1029").startMs], "decode runs to the first save span (CreateVideo)");
  assert.deepEqual([beat("save").startMs, beat("save").endMs], [span(flight, "1029").startMs, flight.endMs]);

  const shifted = developScript(MODEL, record({ shift: { "1105": 5_000 } }));
  const upsample = (entry) => entry.beats.find((b) => b.id === "upsample");
  assert.equal(upsample(shifted).endMs - upsample(script).endMs, 5_000, "a longer upsampler span moves the upsample beat's end");
  assert.equal(shifted.beats.find((b) => b.id === "stage" && b.stage === 2).startMs - beat("stage", 2).startMs, 5_000, "and stage 2 with it");
});

test("recorded steps are drawn at their times; without them, illustrative timing; without a record, none", () => {
  const recorded = developScript(MODEL, record());
  assert.equal(recorded.stepTiming, "recorded");
  const first = recorded.steps.filter((step) => step.stage === 1);
  assert.equal(first.length, 8);
  const sampler = span(record(), "1023");
  assert.deepEqual(first.map((step) => step.endMs), sampler.steps.map((step) => step.tMs), "each step ends at its progress message");
  assert.equal(first[0].startMs, sampler.startMs, "step 1 starts with the span, so it holds the model load");

  const noSteps = developScript(MODEL, record({ steps: false }));
  assert.equal(noSteps.timing, "recorded");
  assert.equal(noSteps.stepTiming, "illustrative timing");
  const even = noSteps.steps.filter((step) => step.stage === 2);
  assert.equal(even.length, 3);
  const length = even[0].endMs - even[0].startMs;
  assert.ok(even.every((step) => Math.abs(step.endMs - step.startMs - length) < 1e-6), "spaced evenly inside the span");

  const partial = record();
  const sampled = partial.spans.find((entry) => entry.nodeId === "1023");
  const half = { ...partial, spans: partial.spans.map((entry) => (entry === sampled ? { ...entry, steps: entry.steps.slice(0, 5) } : entry)) };
  assert.equal(developScript(MODEL, half).stepTiming, "illustrative timing", "five of eight steps is not a recorded ladder");

  const none = developScript(MODEL, null);
  assert.equal(none.timing, "no timeline recorded");
  assert.equal(none.stepTiming, "no timeline recorded");
  assert.equal(none.spans.length, 0);
  assert.deepEqual(none.beats.map((entry) => entry.id), ["setup", "stage", "upsample", "stage", "decode", "save"], "the develop still has its shape, labelled schematic");
});

test("σ at a moment is the step's own two ladder values, stage 2 re-entering at 0.85, slab 0 held, and the beats' own progress", () => {
  const script = developScript(MODEL, record());
  const at = (ms) => developStateAt(script, MODEL, ms);
  const [step1] = script.steps;
  const middle = at((step1.startMs + step1.endMs) / 2);
  assert.equal(middle.stage, 1);
  assert.equal(middle.step, 1);
  assert.deepEqual([middle.sigmaFrom, middle.sigmaTo], [1.0, 0.99375], "step 1 is named by its own two ladder values");
  assert.equal(middle.sigmaKnown, true);
  assert.ok(Math.abs(middle.stepProgress - 0.5) < 1e-9);
  assert.ok(middle.noise < 1 && middle.noise > 0.99375, "the drawn jitter may glide (a depiction); the σ shown does not");
  assert.ok(Math.abs(middle.slab0Mask - 0.3) < 1e-9, "slab 0 keeps 0.3 of its noise in stage 1");
  assert.equal(middle.stepIncludesLoad, true, "stage 1's first step starts with its sampler's span, which holds the model load");
  assert.equal(at(script.steps[1].startMs + 1).stepIncludesLoad, false, "step 2 does not");

  /* Only ladder values, at every moment of both stages. */
  const ladders = new Set(MODEL.stages.flatMap((stage) => stage.ladder.sigmas));
  for (const beat of script.beats.filter((entry) => entry.id === "stage")) {
    for (let fraction = 0; fraction < 1; fraction += 0.013) {
      const state = at(beat.startMs + (beat.endMs - beat.startMs) * fraction);
      assert.ok(ladders.has(state.sigmaFrom) && ladders.has(state.sigmaTo), `σ ${state.sigmaFrom} → ${state.sigmaTo} at ${fraction.toFixed(3)} of stage ${beat.stage} is a ladder value`);
    }
  }

  const stage2 = script.beats.find((entry) => entry.id === "stage" && entry.stage === 2);
  const reentry = at(stage2.startMs);
  assert.equal(reentry.sigmaFrom, 0.85, "shaken back up to stage 2's first σ");
  assert.equal(reentry.stepIncludesLoad, true, "stage 2's first step holds its own load too");
  assert.equal(reentry.slab0Mask, 0, "and slab 0 locked");
  const upsample = script.beats.find((entry) => entry.id === "upsample");
  assert.equal(at(upsample.startMs + (upsample.endMs - upsample.startMs) / 2).noise, 0, "no noise between the stages");
  assert.ok(Math.abs(at(upsample.startMs + (upsample.endMs - upsample.startMs) / 2).split - 0.5) < 1e-9);
  assert.equal(at(upsample.startMs - 1).split, 0);
  assert.equal(at(stage2.startMs).split, 1);
  const decode = script.beats.find((entry) => entry.id === "decode");
  assert.equal(at(decode.startMs).settle, 0);
  assert.ok(Math.abs(at((decode.startMs + decode.endMs) / 2).settle - 0.5) < 1e-9);
  const save = script.beats.find((entry) => entry.id === "save");
  assert.ok(Math.abs(at((save.startMs + save.endMs) / 2).fold - 0.5) < 1e-9);
  assert.equal(at(script.totalMs).fold, 1);

  const dev = benchModelFromReceipt(receiptOf(template("ltx25-lab-dev-i2v-two-stage")));
  const devScript = developScript(dev, null);
  const devStep = devScript.steps.find((step) => step.stage === 1 && step.index === 11);
  const devState = developStateAt(devScript, dev, devStep.startMs);
  assert.equal(devState.sigmaFrom, null, "the dev lane's σ is not recorded");
  assert.equal(devState.sigmaTo, null);
  assert.equal(devState.sigmaKnown, false);
  assert.ok(Math.abs(devState.noise - 0.5) < 1e-9, "its drawn noise follows the step count: halfway through 20 steps");
  assert.equal(developCompression(313_927, 26_000).toFixed(2), "12.07");
  assert.equal(developCompression(10_000, 26_000), 1, "never slower than real time");
});

test("with no timeline the beats are schematic, and fitted to the receipt's window where it has one", () => {
  const fixed = developScript(MODEL, null);
  assert.equal(fixed.schematic, "fixed");
  assert.ok(fixed.steps.every((step) => step.includesLoad === false), "no span, so no step claims to hold a load");
  const fitted = developScript(MODEL, null, { receiptWindowMs: 552_000 });
  assert.equal(fitted.timing, "no timeline recorded");
  assert.equal(fitted.schematic, "receipt window");
  assert.equal(fitted.totalMs, 552_000, "the MAKE total is the receipt's recorded window");
  const scale = 552_000 / fixed.totalMs;
  fitted.beats.forEach((beat, index) => {
    assert.ok(Math.abs(beat.startMs - fixed.beats[index].startMs * scale) < 1e-6 && Math.abs(beat.endMs - fixed.beats[index].endMs * scale) < 1e-6, `${beat.id} keeps its schematic share`);
  });
  assert.equal(developScript(MODEL, record(), { receiptWindowMs: 552_000 }).schematic, null, "a recorded timeline is never refitted");
  assert.equal(developScript(MODEL, null, { receiptWindowMs: 0 }).schematic, "fixed");
});

test("the clock holds the split and the fold for their least shown time, at the compression elsewhere, and says so", () => {
  const script = developScript(MODEL, record());
  const holds = developHolds(script, { split: true });
  assert.deepEqual(holds.map((hold) => [hold.id, hold.minDisplayMs]), [["split", DEVELOP_HOLD_MS.split], ["fold", DEVELOP_HOLD_MS.fold]]);
  assert.deepEqual(developHolds(script, { split: false }).map((hold) => hold.id), ["fold"], "no split drawn, none held");
  const time = fakeTime();
  const clock = new BenchClock({ makeTotalMs: script.totalMs, makeDisplayMs: 26_000, frames: 121, fps: 24, holds, now: time.now, requestFrame: time.requestFrame, cancelFrame: time.cancelFrame });
  const upsample = script.beats.find((beat) => beat.id === "upsample");
  const save = script.beats.find((beat) => beat.id === "save");
  const shown = (from, to) => clock.displayMsAt(to) - clock.displayMsAt(from);
  assert.ok(shown(upsample.startMs, upsample.endMs) >= DEVELOP_HOLD_MS.split - 1e-6, `the split is shown for ${shown(upsample.startMs, upsample.endMs)} ms`);
  assert.ok(shown(save.startMs, save.endMs) >= DEVELOP_HOLD_MS.fold - 1e-6, `the fold is shown for ${shown(save.startMs, save.endMs)} ms`);
  const stage1 = script.beats.find((beat) => beat.id === "stage" && beat.stage === 1);
  assert.ok(Math.abs(shown(stage1.startMs, stage1.endMs) - (stage1.endMs - stage1.startMs) / clock.compression) < 1e-6, "stage 1 at exactly the compression");
  assert.ok(Math.abs(clock.makeDisplayMs - (26_000 + (DEVELOP_HOLD_MS.split - (upsample.endMs - upsample.startMs) / clock.compression) + (DEVELOP_HOLD_MS.fold - (save.endMs - save.startMs) / clock.compression))) < 1e-6, "the make grows by exactly the held time");

  /* Driven by ticks: the clock crosses the split at the held rate, and says it is held. */
  clock.seekMake(upsample.startMs - 50);
  clock.play();
  let tick = 0;
  clock.tick(tick);
  const during = [];
  while (clock.fine().regime === "make" && clock.fine().computeMs < upsample.endMs + 50 && tick < 60_000) {
    tick += 16;
    clock.tick(tick);
    if (clock.fine().computeMs > upsample.startMs && clock.fine().computeMs < upsample.endMs) during.push(clock.fine());
  }
  assert.ok(during.length > 0 && during.every((fine) => fine.held && fine.rate < fine.compression), "held all through the split");
  assert.ok(tick >= DEVELOP_HOLD_MS.split, `crossing the split took ${tick} ms of ticks`);
  clock.seekMake(stage1.startMs + 1000);
  assert.equal(clock.fine().held, false);
  assert.equal(clock.fine().rate, clock.compression);
  clock.destroy();
});

function fakeTime() {
  let now = 0;
  return { now: () => now, set: (value) => { now = value; }, requestFrame: () => 1, cancelFrame: () => undefined };
}

test("the clock advances by time, clamps a long gap, hands MAKE to PLAY and follows the video in PLAY", () => {
  const drive = (hz) => {
    const time = fakeTime();
    const clock = new BenchClock({ makeTotalMs: 300_000, makeDisplayMs: 30_000, frames: 121, fps: 24, now: time.now, requestFrame: time.requestFrame, cancelFrame: time.cancelFrame });
    clock.play();
    for (let tick = 0; tick <= hz; tick += 1) clock.tick((tick * 1000) / hz);
    return clock.fine().computeMs;
  };
  assert.equal(drive(60), 10_000, "one second shown is ten seconds of compute at x10");
  assert.equal(drive(120), drive(60), "a 120 Hz display reaches the same moment as a 60 Hz one");

  const time = fakeTime();
  const clock = new BenchClock({ makeTotalMs: 300_000, makeDisplayMs: 30_000, frames: 121, fps: 24, now: time.now, requestFrame: time.requestFrame, cancelFrame: time.cancelFrame });
  clock.play();
  clock.tick(0);
  clock.tick(60_000);
  assert.equal(clock.fine().computeMs, BENCH_CLOCK_MAX_STEP_MS * 10, "a minute in a hidden tab moves the make 100 ms of shown time");

  const video = { currentTime: 3, paused: true, played: 0, play() { this.paused = false; this.played += 1; }, pause() { this.paused = true; } };
  clock.attachVideo(video);
  clock.seekMake(299_990);
  clock.play();
  clock.tick(100_000);
  clock.tick(100_016);
  assert.equal(clock.fine().regime, "play", "MAKE hands over to PLAY at its end");
  assert.equal(video.played, 1, "and the film starts");
  video.currentTime = 57.4 / 24;
  clock.tick(100_032);
  assert.equal(clock.fine().frame, 57, "PLAY reads the video's own clock");
  clock.step(-1);
  assert.equal(clock.fine().frame, 56);
  clock.step(1, true);
  assert.equal(clock.fine().frame, 64, "Shift and an arrow: one latent group, eight frames");
  clock.destroy();
});

test("React's snapshot changes only on a coarse change, never per frame", () => {
  const time = fakeTime();
  const clock = new BenchClock({ makeTotalMs: 300_000, makeDisplayMs: 300_000, frames: 121, fps: 24, marks: [0, 50_000, 150_000], now: time.now, requestFrame: time.requestFrame, cancelFrame: time.cancelFrame });
  let notified = 0;
  clock.subscribe(() => { notified += 1; });
  clock.play();
  const afterPlay = clock.getSnapshot();
  for (let tick = 0; tick < 50; tick += 1) clock.tick(tick * 16);
  assert.equal(clock.getSnapshot(), afterPlay, "under a second of ticks: the same object");
  for (let tick = 50; tick <= 63; tick += 1) clock.tick(tick * 16);
  assert.notEqual(clock.getSnapshot(), afterPlay, "a whole second is a coarse change");
  assert.equal(clock.getSnapshot().second, 1);
  const beforeMark = notified;
  clock.seekMake(50_000);
  assert.equal(clock.getSnapshot().beat, 1, "a beat is a coarse change");
  assert.ok(notified > beforeMark);
  let frames = 0;
  clock.onFrame(() => { frames += 1; });
  clock.play();
  clock.tick(1_016);
  clock.tick(1_032);
  assert.equal(frames, 2, "canvases hear every frame");
  clock.destroy();
});

test("the deep link names one moment of the one clock", () => {
  assert.deepEqual(parseBenchMoment("make:123.4"), { regime: "make", seconds: 123.4 });
  assert.deepEqual(parseBenchMoment("play:57"), { regime: "play", frame: 57 });
  for (const bad of ["make:", "play:5.5", "stop:1", "make:-1", 42, null]) assert.equal(parseBenchMoment(bad), null, `refused: ${bad}`);
  assert.equal(formatBenchMoment({ regime: "make", computeMs: 123_456, frame: 0 }), "make:123.5");
  assert.equal(formatBenchMoment({ regime: "play", computeMs: 0, frame: 57 }), "play:57");
  const id = "ba313cc9-f8c7-4b2a-8078-0daebcb6775c";
  /* Since Film mode (Visualize v2) a link also names a project and a mode; a take link is the take view. */
  assert.deepEqual(parseVisualizeLink({ run: id, partner: "../etc", t: "play:57" }), { runId: id, partnerId: null, moment: { regime: "play", frame: 57 }, projectId: null, mode: "take" }, "only a Run id is a Run");
  assert.equal(visualizeHref({ runId: id, moment: "make:12.5" }), `/rnd?tab=visualize&run=${id}&t=make:12.5`);
});
