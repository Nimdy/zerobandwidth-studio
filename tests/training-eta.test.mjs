/**
 * THE ESTIMATE (Training Studio B21, issue #181): always labelled, always
 * with its arithmetic and its basis. G0's measured rates before a launch has
 * 20 steps of its own, this run's own mean after; previews by arithmetic
 * until the run times its own stills; saves at G0's save time; the load's
 * remainder before the first step. The numbers checked here are G0's own
 * (lib/training/training-rates.ts) combined by hand, so the test is the sum,
 * not a re-run of the function.
 *
 * Break-tested 2026-09-28, each by hand, seen red, restored:
 *   - the switch to this run's rate after 20 steps removed: tests 3 and 5 fail;
 *   - the in-progress preview point counted whole: test 4 fails;
 *   - a checkpoint target not counting the step it is saved in: test 5 fails.
 * Break-tested 2026-09-28 (review of the Studio), seen red, restored:
 *   - nextCheckpoint taking the next multiple while the bar shows a save
 *     step whose checkpoint has not landed: test 6 fails ("Stop after 200 ·
 *     ≈1 h 07 m" where the supervisor stops after 100, 43 s away).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { trainingEstimate, nextCheckpoint } = await import("@/lib/training/training-eta");
const { stopAtCheckpointWords } = await import("@/lib/training/training-studio-status");
const { G0_RATES, previewStillSeconds } = await import("@/lib/training/training-rates");
const { trainingRecipe } = await import("@/lib/training/training-recipes");
const { PREVIEW_HOUSE } = await import("@/lib/training/training-preview-plan");

const STILLS = trainingRecipe("ltx25-subject-stills-v2");
const CLIPS = trainingRecipe("ltx25-subject-clips121-v2");
const NOW = Date.parse("2026-09-28T20:00:00.000Z");
const PLAN = { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: [0, 1, 2, 3].map((index) => ({ index, prompt: `bndw ${index}`, seed: index, label: "", purpose: "held-out", source: "typed" })) };

function input(overrides = {}) {
  return {
    recipe: STILLS, mix: { stills: 27, clips: 0 }, plan: null, step: 0, launchStartStep: 0, beforeFirstStep: true, sinceSpawnS: null,
    stepDurations: [], medianStillS: null, sampled: new Set(), saved: new Set(), inProgress: null, nowMs: NOW, ...overrides,
  };
}

const close = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual} vs ${expected}`);

test("1. before anything runs: G0's rate for the bucket, its load and warm-up, ten saves; no range without a mix or previews", () => {
  const eta = trainingEstimate(input());
  const x1 = G0_RATES.x1;
  assert.equal(eta.label, "estimate");
  assert.equal(eta.basis, "g0");
  close(eta.parts.steps.pointS, 1000 * x1.sPerStep, "steps");
  close(eta.parts.load.pointS, x1.loadS + (x1.firstStepS - x1.sPerStep), "load");
  close(eta.parts.saves.pointS, 10 * x1.saveS, "saves: 100..900 and the final");
  assert.equal(eta.parts.previews.pointS, 0);
  close(eta.pointS, 1000 * x1.sPerStep + x1.loadS + x1.firstStepS - x1.sPerStep + 10 * x1.saveS, "total");
  assert.equal(eta.lowS, eta.pointS);
  assert.equal(eta.highS, eta.pointS);
  assert.match(eta.arithmetic, /^1000 steps × 4\.06 s \+ 10 saves × 3\.08 s \+ load and first step/);
  assert.match(eta.basisWords, /G0 at x1: 4\.06 s a step \(30 steps, the studio down\)/);
  assert.equal(eta.finishAt, new Date(NOW + eta.pointS * 1000).toISOString());
  // Half the load already spent: only its remainder counts.
  close(trainingEstimate(input({ sinceSpawnS: 100 })).parts.load.pointS, x1.loadS - 100 + x1.firstStepS - x1.sPerStep, "load remainder");
});

test("2. a mixed set: G0's rates mixed by its items, spanning the fastest and slowest bucket (arithmetic)", () => {
  const eta = trainingEstimate(input({ recipe: CLIPS, mix: { stills: 19, clips: 12 }, beforeFirstStep: false, step: 412 }));
  const mixed = (19 * G0_RATES.x1.sPerStep + 12 * G0_RATES.x121.sPerStep) / 31;
  assert.equal(eta.basis, "arithmetic");
  close(eta.parts.steps.pointS, 588 * mixed, "point");
  close(eta.parts.steps.lowS, 588 * G0_RATES.x1.sPerStep, "low");
  close(eta.parts.steps.highS, 588 * G0_RATES.x121.sPerStep, "high");
  assert.match(eta.basisWords, /19 at x1 4\.06 s, 12 at x121 39\.77 s/);
  assert.match(eta.basisWords, /data_loader\.py 709/);
});

test("3. after 20 steps of its own: this run's mean over its last 100, ± two standard errors", () => {
  const durations = [...Array(50).fill(100), ...Array.from({ length: 100 }, (_, i) => (i % 2 ? 38 : 42))];
  const eta = trainingEstimate(input({ recipe: CLIPS, mix: { stills: 0, clips: 12 }, beforeFirstStep: false, step: 412, stepDurations: durations }));
  assert.equal(eta.basis, "this-run");
  close(eta.parts.steps.pointS, 588 * 40, "the last 100 only, mean 40");
  const se = Math.sqrt(100 * 4 / 99) / 10;
  close(eta.parts.steps.lowS, 588 * (40 - 2 * se), "low");
  close(eta.parts.steps.highS, 588 * (40 + 2 * se), "high");
  assert.match(eta.arithmetic, /^588 steps × 40\.0 s/);
  assert.equal(trainingEstimate(input({ recipe: CLIPS, mix: { stills: 0, clips: 12 }, beforeFirstStep: false, step: 19, stepDurations: durations.slice(0, 19) })).basis, "g0", "19 steps are not yet the run's own rate");
});

test("4. previews: the points still to come, by arithmetic until the run times its own; a point in progress counts only what is left", () => {
  const still = previewStillSeconds();
  const at412 = trainingEstimate(input({ recipe: CLIPS, mix: { stills: 0, clips: 12 }, plan: PLAN, beforeFirstStep: false, step: 412, sampled: new Set([0, 100, 200, 300, 400]), saved: new Set([100, 200, 300, 400]) }));
  close(at412.parts.previews.lowS, 6 * 4 * still.low, "500..900 and 1000: 6 points of 4 previews, the scaled estimate's low end each");
  close(at412.parts.previews.highS, 6 * 4 * still.high, "its high end each");
  assert.match(at412.parts.previews.words, /^6 preview points × .* \(scaled estimate, not yet timed in this run\)$/);
  const measured = trainingEstimate(input({ recipe: CLIPS, mix: { stills: 0, clips: 12 }, plan: PLAN, beforeFirstStep: false, step: 412, medianStillS: 150, sampled: new Set([0, 100, 200, 300, 400]) }));
  close(measured.parts.previews.pointS, 24 * 150, "this run's median still");
  assert.match(measured.parts.previews.words, /this run's median still/);
  const drawing = trainingEstimate(input({ recipe: CLIPS, mix: { stills: 0, clips: 12 }, plan: PLAN, beforeFirstStep: false, step: 400, medianStillS: 100, sampled: new Set([0, 100, 200, 300]), inProgress: { step: 400, drawn: 3 } }));
  close(drawing.parts.previews.pointS, (1 + 6 * 4) * 100, "one still left at 400, then six points");
});

test("5. to a checkpoint: the steps up to and including the one it is saved in, its save, and its previews when they count", () => {
  assert.equal(nextCheckpoint(412, CLIPS, { saved: new Set([100, 200, 300, 400]), launchStartStep: 0 }), 500);
  assert.equal(nextCheckpoint(950, CLIPS, { saved: new Set([100, 200, 300, 400, 500, 600, 700, 800, 900]), launchStartStep: 0 }), 1000);
  const base = input({ recipe: CLIPS, mix: { stills: 0, clips: 12 }, plan: PLAN, beforeFirstStep: false, step: 412, stepDurations: Array(30).fill(40), medianStillS: 100, sampled: new Set([0, 100, 200, 300, 400]), saved: new Set([100, 200, 300, 400]) });
  const withPreviews = trainingEstimate({ ...base, target: { step: 500, includePreviews: true } });
  close(withPreviews.parts.steps.pointS, 89 * 40, "413..500 and the step it is saved in");
  close(withPreviews.parts.saves.pointS, G0_RATES.x121.saveS, "one save");
  close(withPreviews.parts.previews.pointS, 4 * 100, "its four previews");
  const without = trainingEstimate({ ...base, target: { step: 500, includePreviews: false } });
  assert.equal(without.parts.previews.pointS, 0);
  assert.equal(trainingEstimate({ ...base, saved: new Set([100, 200, 300, 400, 500]), step: 500, target: { step: 500, includePreviews: false } }).parts.steps.pointS, 0, "already saved: nothing to train");
});

test("6. while the bar shows a save step, its checkpoint is the next one until its optimizer lands; a launch never saves its own first step", () => {
  // ai-toolkit ecee894: step_num = N, train, save N, sample N, and only then the bar moves to N+1 (BaseSDTrainProcess.py 2538, 2549-2553, 2711-2727, 2793).
  const saved = new Set([100, 200, 300]);
  assert.equal(nextCheckpoint(400, CLIPS, { saved, launchStartStep: 0 }), 400, "the bar at 400, checkpoint 400 not landed: it is the one a stop waits for");
  assert.equal(nextCheckpoint(400, CLIPS, { saved: new Set([...saved, 400]), launchStartStep: 0 }), 500, "landed: the next");
  assert.equal(nextCheckpoint(500, CLIPS, { saved: new Set(), launchStartStep: 500 }), 600, "a resume from 500 never saves 500 again");
  assert.equal(nextCheckpoint(0, CLIPS, { saved: new Set(), launchStartStep: 0 }), 100, "step 0 is never a save");
  assert.equal(nextCheckpoint(412, CLIPS, { saved, launchStartStep: 0 }), 500);
  // The status line's words at the bar = 100, nothing saved yet, at x121's G0 rate: checkpoint 100 and its one step, not 200.
  const base = input({ recipe: CLIPS, mix: { stills: 0, clips: 12 }, beforeFirstStep: false, step: 100, stepDurations: Array(99).fill(G0_RATES.x121.sPerStep) });
  const next = nextCheckpoint(100, CLIPS, { saved: base.saved, launchStartStep: 0 });
  const words = stopAtCheckpointWords({ step: next, estimate: trainingEstimate({ ...base, target: { step: next, includePreviews: true } }) });
  assert.equal(next, 100);
  assert.match(words, /^Stop after 100 · ≈43 s · loses nothing$/, words);
});
