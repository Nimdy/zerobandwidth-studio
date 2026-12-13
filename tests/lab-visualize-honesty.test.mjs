/**
 * THE VISUALIZE TAB SAYS WHAT EACH THING IS (review of 2026-09-27).
 *
 * Held here, on the House two-stage graph, the x2 upscaler and the tab's own
 * pure modules and components:
 *   1. a saved file's stamp says where its TIMING came from: a schematic
 *      develop is stamped schematic, never "from the flight record"; a loop
 *      says what compression its shown seconds ran at;
 *   2. the stage clock and the rail never call schematic durations
 *      "compute";
 *   3. the readout names a step by its own two ladder values, never an
 *      interpolated σ, and says when a step holds the model load; the
 *      Descent's dot stays on the staircase;
 *   4. every "receipt" tag is the receipt's: the floors are this build's
 *      code, the memory policy and the Run's seed are the Run's row, and the
 *      stage legend tags the points by the grid's own writer (the output file
 *      for an upscaler), as the spec card does;
 *   5. a focused control keeps the keys it answers to;
 *   6. the three views draw three pictures in MAKE and in PLAY, and Develop
 *      lands where its PLAY begins;
 *   7. the upsampler's split does not dim the cloud: stage 2 at σ 0.85 gives
 *      off at least the light of stage 1 near the same σ;
 *   8. a recorded WebM gets its Duration, and nothing else changes.
 *
 * Break-tested 2026-09-27, each mutation made and reverted:
 *   - the old fixed stamp sentence ("Counts, σ ladders, seeds, timing and
 *     colours from the Run's receipt, flight record and pixels") fails 1;
 *   - `clockText` saying "of compute" whatever the timing fails 2;
 *   - the readout printing an interpolated σ (from + (to - from) x progress)
 *     fails 3;
 *   - tagging the floors "receipt" again fails 4, and so does the stage
 *     legend's points tag hard-coded to "receipt";
 *   - `targetOwnsKey` returning false for a BUTTON fails 5;
 *   - the camera taking the face-on branch for `regime === "play"` in every
 *     view (the defect) fails 6;
 *   - `pointLight` dimming by the drawn point count again fails 7 (stage 2
 *     gives off 0.55 of stage 1's light);
 *   - `withWebmDuration` inserting the Duration without growing the Info's
 *     size fails 8.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const { benchModelFromReceipt } = await import("@/lib/lab/viz/bench-model");
const { projectLabFlightSpans } = await import("@/lib/lab/viz/flight-spans");
const { developScript, developStateAt } = await import("@/lib/lab/viz/develop-script");
const { BenchClock } = await import("@/lib/lab/viz/bench-clock");
const { stampLines } = await import("@/lib/lab/viz/stamp");
const { clockText, railMakeLabel, timingClause } = await import("@/lib/lab/viz/timing-words");
const { stageReadout } = await import("@/lib/lab/viz/stage-readout");
const { descentMarker } = await import("@/lib/lab/viz/descent-marker");
const { benchSpecRows } = await import("@/lib/lab/viz/bench-line");
const { stagePlan } = await import("@/lib/lab/viz/stage-plan");
const { vizKeyAction, targetOwnsKey } = await import("@/lib/lab/viz/viz-keys");
const { stageCamera, stageBlock, DEFAULT_BLOCK_ORBIT, pointEnergy, buildPointLayout } = await import("@/lib/lab/viz/stage-scene");
const { withWebmDuration, webmDurationMs } = await import("@/lib/lab/viz/webm-duration");

const template = (name) => JSON.parse(readFileSync(`templates/${name}.json`, "utf8"));
const receiptOf = (graph) => ({
  status: "available", runId: "fixture", run: null, evidenceEpoch: null, history: [], artifacts: { inputs: [], outputs: [] }, unavailableReason: null, message: null,
  links: { "executed-graph": { state: "present", latestEvent: { payload: { graph, graphSha256: "f".repeat(64) } } } },
});
const HOUSE_GRAPH = template("ltx25-lab-i2v-two-stage");
const HOUSE = benchModelFromReceipt(receiptOf(HOUSE_GRAPH));

function bench(model = HOUSE, overrides = {}) {
  return {
    runId: "c1b2c3d4-0000-4000-8000-00000000000c", mode: "i2v", packageId: "ltx25-i2v-two-stage", revisionId: null, status: "succeeded", runSeed: 424242,
    createdAt: "2026-09-27T00:00:00Z", startedAt: null, finishedAt: null, model,
    manifest: { sha256: "c".repeat(64), artifacts: [], totalBytes: null },
    output: { sha256: "e".repeat(64), byteLength: 1, mediaKind: "video", probe: { width: 960, height: 512, frames: 121, fps: 24, videoCodec: "h264", pixelFormat: "yuv420p", audioCodec: null }, probeError: null },
    telemetry: { memory: null, engine: null, source: "fixture" }, floors: null, memoryPolicy: null, receiptWindow: null,
    ...overrides,
  };
}

/** A whole flight record for the House graph: every node, the samplers with steps (or without). */
function flight({ steps = true } = {}) {
  const order = Object.keys(HOUSE_GRAPH).sort((a, b) => Number(a) - Number(b));
  const samplers = order.filter((id) => HOUSE_GRAPH[id].class_type === "SamplerCustomAdvanced");
  const events = [{ tMs: 0, type: "execution_start", nodeId: null, value: null, max: null, payload: {} }];
  let clock = 10;
  for (const id of order) {
    events.push({ tMs: clock, type: "executing", nodeId: id, value: null, max: null, payload: {} });
    const count = id === samplers[0] ? 8 : id === samplers[1] ? 3 : 0;
    const length = count ? count * 9_000 + 12_000 : 900;
    if (steps) for (let step = 1; step <= count; step += 1) events.push({ tMs: clock + 12_000 + step * 9_000 - 5, type: "progress", nodeId: id, value: step, max: count, payload: {} });
    clock += length;
  }
  events.push({ tMs: clock, type: "execution_success", nodeId: null, value: null, max: null, payload: {} });
  const projection = projectLabFlightSpans(events);
  return { ...projection, spans: projection.spans.map((span) => ({ ...span, classType: HOUSE_GRAPH[span.nodeId]?.class_type ?? null })) };
}

const fineAt = (script, computeMs, extra = {}) => {
  const clock = new BenchClock({ makeTotalMs: script.totalMs, makeDisplayMs: 26_000, frames: 121, fps: 24, requestFrame: () => 1, cancelFrame: () => undefined });
  clock.seekMake(computeMs);
  const fine = { ...clock.fine(), ...extra };
  clock.destroy();
  return fine;
};

test("a saved file's stamp says where its timing came from, and a loop how much compute its seconds cover", () => {
  const schematic = developScript(HOUSE, null);
  const line = (lines) => lines[2];
  const noTimeline = line(stampLines(bench(), "make:30.0", "develop", { script: schematic, flightLabel: "no timeline recorded" }));
  assert.match(noTimeline, /^Timing: schematic, nothing recorded \(every duration is drawn\)\./);
  assert.doesNotMatch(noTimeline, /flight record|timing and colours from/i, "a schematic develop is never stamped as recorded");

  const fitted = developScript(HOUSE, null, { receiptWindowMs: 552_000 });
  assert.match(line(stampLines(bench(), "make:30.0", "develop", { script: fitted, flightLabel: "no timeline recorded" })), /schematic, nothing recorded \(the beats are drawn to fill the receipt's 552\.0 s ComfyUI window\)/);

  const spansOnly = developScript(HOUSE, flight({ steps: false }));
  assert.equal(spansOnly.stepTiming, "illustrative timing");
  assert.match(line(stampLines(bench(), "make:30.0", "develop", { script: spansOnly, flightLabel: "flight record · trace-backfill" })), /node spans from the flight record; steps: illustrative, spaced evenly/);

  const whole = developScript(HOUSE, flight());
  assert.match(line(stampLines(bench(), "make:30.0", "develop", { script: whole, flightLabel: "flight record · live" })), /node spans from the flight record; every step at its recorded time/);
  assert.match(timingClause({ script: whole, flightLabel: "flight record · live · incomplete" }), /which is incomplete/);
  assert.match(timingClause({ script: whole, flightLabel: "provisional · expires 2026-09-28T22:20:00.000Z" }), /the trace table's rows \(provisional\)/);

  const loop = stampLines(bench(), "make:120.0", "develop", { script: whole, flightLabel: "flight record · live", loop: { seconds: 10, regime: "make", compression: 12.07 } })[0];
  assert.match(loop, /make:120\.0 \+ 10 s shown at ×12\.1 \(about 121 s of MAKE/, "ten shown seconds say they cover about 121 of compute");
  assert.match(stampLines(bench(), "play:60", "film", { script: whole, flightLabel: "flight record · live", loop: { seconds: 10, regime: "play", compression: 12.07 } })[0], /play:60 \+ 10 s of the film at its own rate/);
});

test("the stage clock and the rail never call schematic durations compute", () => {
  const schematic = developScript(HOUSE, null);
  const clock = clockText(fineAt(schematic, 10_000), schematic);
  assert.match(clock, /^MAKE · 0:10\.0 \/ 0:\d\d\.\d schematic, not recorded · shown ×1\.0$/);
  assert.doesNotMatch(clock, /compute/);
  assert.doesNotMatch(railMakeLabel(schematic, false), /compute/);
  assert.equal(railMakeLabel(schematic, false), "MAKE · schematic durations, nothing recorded");

  const fitted = developScript(HOUSE, null, { receiptWindowMs: 552_000 });
  assert.match(clockText(fineAt(fitted, 30_000), fitted), /schematic beats in the receipt's window · shown ×21\.2$/);
  assert.equal(railMakeLabel(fitted, false), "MAKE · 9:12.0 receipt window · beats schematic, not recorded");
  assert.doesNotMatch(railMakeLabel(fitted, true), /compute/);

  const recorded = developScript(HOUSE, flight());
  assert.match(clockText(fineAt(recorded, 30_000), recorded), /of compute · shown ×/);
  assert.match(railMakeLabel(recorded, false), /of ComfyUI compute$/);
  assert.match(clockText(fineAt(recorded, 30_000, { held: true, rate: 2 }), recorded), /shown ×2\.0, held \(×\d+\.\d elsewhere\)$/, "a held moment says so, and says the compression elsewhere");
});

test("a step is named by its own two ladder values, a first step says it holds the load, and the dot stays on the staircase", () => {
  const script = developScript(HOUSE, flight());
  const plan = stagePlan(bench());
  const context = { model: HOUSE, plan, stepTiming: script.stepTiming, view: "develop" };
  const step5 = script.steps.find((step) => step.stage === 1 && step.index === 5);
  const mid5 = developStateAt(script, HOUSE, (step5.startMs + step5.endMs) / 2);
  assert.match(stageReadout(mid5, context), /^STAGE 1 · step 5 of 8 · σ 0\.975 → 0\.909375 · slab 0 mask 0\.3$/);
  const first = developStateAt(script, HOUSE, script.steps[0].startMs + 500);
  assert.match(stageReadout(first, context), /^STAGE 1 · step 1 of 8 · σ 1\.0 → 0\.99375 · slab 0 mask 0\.3 · includes the model load; ComfyUI does not report where it ends$/);
  const stage2 = script.steps.find((step) => step.stage === 2 && step.index === 1);
  assert.match(stageReadout(developStateAt(script, HOUSE, stage2.startMs + 10), context), /σ 0\.85 → 0\.725 · re-noised to 0\.85 · slab 0 mask 0 · includes the model load/);
  const illustrative = developScript(HOUSE, flight({ steps: false }));
  assert.match(stageReadout(developStateAt(illustrative, HOUSE, illustrative.steps[3].startMs + 1), { ...context, stepTiming: illustrative.stepTiming }), /step timing illustrative$/);
  assert.equal(stageReadout(null, { ...context, view: "film" }), "PLAY · the take, as the file holds it");

  const ladder = new Set(HOUSE.stages.flatMap((stage) => stage.ladder.sigmas));
  for (let progress = 0; progress <= 1; progress += 0.01) {
    const at = descentMarker({ step: 5, sigmaFrom: 0.975, sigmaTo: 0.909375, stepProgress: progress });
    if (!at.onRiser) {
      assert.ok(ladder.has(at.sigma), `on the tread the dot is at a ladder value (${at.sigma})`);
      assert.ok(at.tread >= 4 && at.tread < 5, "and walks its own tread");
    } else {
      assert.equal(at.tread, 5, "it drops down the riser at the tread's end, never diagonally");
    }
  }
  assert.equal(descentMarker({ step: 5, sigmaFrom: 0.975, sigmaTo: 0.909375, stepProgress: 1 }).sigma, 0.909375);
});

test("every receipt tag is the receipt's: floors are this build's code, the policy and the seed the Run's row, the points the grid's own writer", async () => {
  const floors = { profile: "dgx-spark", engine: "ltx", engineMinFreeBytes: 32 * 1024 ** 3, engineRule: "BF16", hostMinAvailableGb: 12, hostRule: "HOST_MIN_AVAILABLE_GB", note: "this build" };
  const rows = benchSpecRows(bench(HOUSE, { floors, memoryPolicy: { id: "bf16-lowvram", argv: null } }));
  const kind = (label) => rows.find((row) => row.label === label).provenance;
  assert.equal(kind("Load floor"), "code");
  assert.equal(kind("Host floor"), "code");
  assert.equal(kind("Memory policy"), "run");
  assert.equal(kind("Run seed"), "run");
  assert.equal(kind("Run"), "run");
  assert.equal(kind("Stage 1 σ"), "receipt");

  const upscaler = benchModelFromReceipt(receiptOf(template("ltx25-lab-pixel-upscaler-x2")));
  const probe = { width: 3840, height: 2176, frames: 49, fps: 24, videoCodec: "h264", pixelFormat: "yuv420p10le", audioCodec: null };
  const upscaled = bench(upscaler, { output: { sha256: "a".repeat(64), byteLength: 1, mediaKind: "video", probe, probeError: null } });
  assert.equal(benchSpecRows(upscaled).find((row) => row.label === "Latent drawn").provenance, "measurement", "the spec card: the output file's grid is measured");

  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/viz-stage"] });
  const { VizStage } = await runtime.load("@/components/rnd/lab/viz/viz-stage");
  const tags = (value) => {
    const plan = stagePlan(value);
    const script = developScript(value.model, null);
    const clock = new BenchClock({ makeTotalMs: script.totalMs, makeDisplayMs: 26_000, frames: plan.frames, fps: plan.fps, requestFrame: () => 1, cancelFrame: () => undefined });
    const tree = runtime.render(VizStage, { clock, bench: value, plan, script, volume: null, colors: null, video: null, view: "develop", reducedMotion: true, apiRef: { current: null }, timingKind: "depiction" });
    clock.destroy();
    return renderedNodes(tree, (node) => node.type === "span" && renderedNodes(node, (child) => child.type === "opaque-component").length === 1)
      .map((node) => [renderedText(node).replace(/\s+/g, " ").replace(/ ,/g, ",").trim(), renderedNodes(node, (child) => child.type === "opaque-component")[0].props.kind]);
  };
  assert.deepEqual(tags(upscaled).find(([label]) => label === "points"), ["points", "measurement"], "the stage legend agrees with the spec card for an upscaler");
  assert.deepEqual(tags(bench()).find(([label]) => label === "points"), ["points", "receipt"]);
  assert.deepEqual(tags(bench()).find(([label]) => label.startsWith("timing")), ["timing, schematic", "depiction"], "a schematic timing is labelled schematic beside its tag");
  runtime.dispose();
});

test("a focused control keeps the keys it answers to; the tab takes the rest", () => {
  const on = (tagName, key, role = null) => vizKeyAction({ key, target: { tagName, role } });
  assert.equal(on("BUTTON", " "), null, "Space presses a focused button");
  assert.equal(on("BUTTON", "Enter"), null);
  assert.equal(on("BUTTON", "ArrowRight", "radio"), null, "the arrows move a radio group's choice");
  assert.equal(on("A", " "), null);
  assert.equal(on("SUMMARY", " "), null);
  assert.equal(on("DIV", " ", "button"), null);
  assert.equal(on("INPUT", "r"), null, "a text field keeps every key");
  assert.deepEqual(on("BUTTON", "r"), { kind: "replay" }, "R still replays from a focused button");
  assert.deepEqual(on("DIV", " "), { kind: "toggle" });
  assert.deepEqual(on("DIV", "ArrowLeft"), { kind: "step", direction: -1, big: false });
  assert.deepEqual(vizKeyAction({ key: "ArrowRight", shiftKey: true, target: { tagName: "CANVAS" } }), { kind: "step", direction: 1, big: true });
  assert.deepEqual(on("DIV", "3"), { kind: "beat", index: 2 });
  assert.deepEqual(on("BODY", "f"), { kind: "fullscreen" });
  assert.equal(vizKeyAction({ key: " ", ctrlKey: true, target: { tagName: "DIV" } }), null, "a modifier is the browser's");
  assert.equal(targetOwnsKey({ tagName: "DIV", isContentEditable: true }, "x"), true);
});

test("the three views draw three pictures in MAKE and in PLAY, and Develop lands where its PLAY begins", () => {
  const block = stageBlock(1920, 1088, 121, 24);
  const camera = (view, regime, fold = 1) => Array.from(stageCamera(block, 16 / 9, { view, regime, fold, displaySec: 30, frontT: regime === "play" ? 0.25 : 0, orbit: DEFAULT_BLOCK_ORBIT, reducedMotion: false }).viewProjection);
  for (const regime of ["make", "play"]) {
    const [develop, film, orbit] = ["develop", "film", "block"].map((view) => camera(view, regime, 0.4));
    assert.notDeepEqual(develop, film, `${regime}: Develop and Film differ`);
    assert.notDeepEqual(develop, orbit, `${regime}: Develop and Block differ`);
    assert.notDeepEqual(film, orbit, `${regime}: Film and Block differ`);
  }
  const landed = stageCamera(block, 16 / 9, { view: "develop", regime: "make", fold: 1, displaySec: 30, frontT: 0, orbit: DEFAULT_BLOCK_ORBIT, reducedMotion: false });
  const begins = stageCamera(block, 16 / 9, { view: "develop", regime: "play", fold: 1, displaySec: 99, frontT: 0, orbit: DEFAULT_BLOCK_ORBIT, reducedMotion: false });
  Array.from(landed.viewProjection).forEach((value, index) => assert.ok(Math.abs(value - begins.viewProjection[index]) < 1e-5, "the fold ends on PLAY's first picture: no jump at the seam"));
});

test("the upsampler's split does not dim the cloud: stage 2 at σ 0.85 gives off stage 1's light", () => {
  /* A House take at 1920x1088 for five seconds: 30x17x16 = 8,160 in stage 1, split into 60x34x16 = 32,640 (the plan's own counts). */
  const stage1 = { width: 30, height: 17, latentFrames: 16 };
  const stage2 = { width: 60, height: 34, latentFrames: 16 };
  const cell = (grid) => 2 / grid.height;
  const cloud1 = buildPointLayout({ width: stage1.width, height: stage1.height, latentFrames: stage1.latentFrames }, 121, null);
  const cloud2 = buildPointLayout({ width: stage2.width, height: stage2.height, latentFrames: stage2.latentFrames }, 121, { width: stage1.width, height: stage1.height, factor: 2 });
  assert.equal(cloud2.count, 4 * cloud1.count, "the split: four points for one");
  const before = pointEnergy(cloud1, cell(stage1), 0.909375);
  const after = pointEnergy(cloud2, cell(stage2), 0.85);
  assert.ok(after >= 0.95 * before, `stage 2 at 0.85 gives off ${(after / before).toFixed(2)} of stage 1's light at 0.909375`);
});

/* A WebM as MediaRecorder writes it: EBML header, a Segment of unknown size, an Info with no Duration, Tracks, one Cluster. */
function recordedWebm({ knownSegment = false } = {}) {
  const docType = [0x42, 0x82, 0x84, ...Buffer.from("webm")];
  const header = [0x1a, 0x45, 0xdf, 0xa3, 0x80 | docType.length, ...docType];
  const infoBody = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x4d, 0x80, 0x86, ...Buffer.from("Chrome")];
  const info = [0x15, 0x49, 0xa9, 0x66, 0x80 | infoBody.length, ...infoBody];
  const tracks = [0x16, 0x54, 0xae, 0x6b, 0x80];
  const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x81, 0x00, 0xa3, 0x84, 0x81, 0x00, 0x00, 0x80];
  const body = [...info, ...tracks, ...cluster];
  const segmentSize = knownSegment ? [0x40, body.length] : [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  return { bytes: Uint8Array.from([...header, 0x18, 0x53, 0x80, 0x67, ...segmentSize, ...body]), tail: Uint8Array.from([...tracks, ...cluster]) };
}

test("a recorded WebM gets its Duration, and nothing else changes", () => {
  for (const knownSegment of [false, true]) {
    const { bytes, tail } = recordedWebm({ knownSegment });
    assert.equal(webmDurationMs(bytes), null, "as recorded: no Duration");
    const patched = withWebmDuration(bytes, 10_020);
    assert.equal(webmDurationMs(patched), 10_020, `the Duration reads back (${knownSegment ? "known" : "unknown"} Segment size)`);
    assert.equal(patched.length, bytes.length + 11, "one Duration element, 11 bytes");
    assert.deepEqual(patched.subarray(patched.length - tail.length), tail, "the Tracks and the Cluster are copied as they were");
    if (knownSegment) assert.equal(patched[header(patched) + 5], bytes[header(bytes) + 5] + 11, "a known Segment size grows by the element");
    assert.deepEqual(withWebmDuration(patched, 4_000).length, patched.length, "a second patch rewrites the Duration in place");
    assert.equal(webmDurationMs(withWebmDuration(patched, 4_000)), 4_000);
  }
  const notWebm = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);
  assert.equal(withWebmDuration(notWebm, 10_000), notWebm, "an MP4 (or anything else) is returned untouched");
});

function header(bytes) {
  return 5 + (bytes[4] & 0x7f);
}
