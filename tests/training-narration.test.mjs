/**
 * THE NOW CARD'S STATE AND WORDS (Training Studio narration, issue #181):
 * one state read from the records, one sentence of what and one of why. A
 * refusal and a failure are the Cockpit's recorded words, verbatim; every
 * number quoted is G0's table or this run's own.
 *
 * Break-tested 2026-09-28, by hand, seen red, restored: the refusal's
 * narration built from a fixed sentence instead of the recorded one: test 2
 * fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { trainingNow, trainingNarration } = await import("@/lib/training/training-narration");
const { G0_RATES } = await import("@/lib/training/training-rates");

const base = { runStatus: "running", jobStatus: "running", jobPhase: "training", activity: null, step: null, maxSteps: 1000, stopMode: null, outcome: null, outcomeSentence: null, events: [] };
const ctx = { subjectName: "Bandwidth", trainItems: 27, rank: 32, bucket: "x121", sPerStep: null };
const ev = (kind, extra = {}) => ({ launchId: "L", seq: 1, t: 1, at: "2026-09-28T20:00:00Z", kind, ...extra });

test("1. the state, read from the records", () => {
  const kind = (patch) => trainingNow({ ...base, ...patch }).kind;
  assert.equal(kind({ jobStatus: "queued", runStatus: "queued", jobPhase: null }), "queued");
  assert.equal(kind({ jobPhase: "guardian" }), "admitting");
  assert.equal(kind({ activity: null, events: [ev("spawned"), ev("load-text-encoder")] }), "loading");
  assert.equal(trainingNow({ ...base, events: [ev("load-text-encoder")] }).sub, "load-text-encoder");
  assert.deepEqual(trainingNow({ ...base, activity: { kind: "caching", step: null, k: 12, n: 31, t: 1 } }), { ...trainingNow({ ...base, activity: { kind: "caching", step: null, k: 12, n: 31, t: 1 } }), kind: "caching", k: 12, n: 31 });
  assert.deepEqual([trainingNow({ ...base, activity: { kind: "previewing", step: 0, k: 2, n: 4, t: 1 } }).kind, trainingNow({ ...base, activity: { kind: "previewing", step: 0, k: 2, n: 4, t: 1 } }).k], ["previewing", 2]);
  assert.equal(kind({ activity: { kind: "training", step: 412, k: null, n: null, t: 1 }, step: 412 }), "training");
  assert.equal(kind({ activity: { kind: "saving", step: 500, k: null, n: null, t: 1 } }), "saving");
  assert.equal(kind({ runStatus: "stopping", stopMode: "checkpoint", activity: { kind: "training", step: 412, k: null, n: null, t: 1 } }), "stopping");
  const settled = { ...base, jobStatus: null, jobPhase: null };
  assert.equal(kind({ ...settled, outcome: "completed" }), "done");
  assert.equal(kind({ ...settled, outcome: "stopped-at-checkpoint" }), "stopped");
  assert.equal(kind({ ...settled, outcome: "watchdog-memory" }), "failed-memory");
  assert.equal(kind({ ...settled, outcome: "orphaned" }), "orphaned");
  assert.equal(kind({ ...settled, outcome: "oom" }), "failed");
  assert.equal(kind({ ...settled, outcome: "refused" }), "refused");
});

test("2. a refusal and a failure are the recorded words, verbatim; nothing offers to retry", () => {
  const sentence = "Refused before anything was started. The pool has 40.0 GiB available after ComfyUI was emptied and the planner released, and a 121-frame run needs 81 GiB. Nothing was started.";
  const refused = trainingNarration(trainingNow({ ...base, jobStatus: null, outcome: "refused", outcomeSentence: sentence }), ctx);
  assert.equal(refused.what, sentence);
  assert.equal(refused.why, "Nothing started. Start again is the ordinary Start, pressed by you.");
  // A refused RESUME keeps its run's checkpoints: its words name Resume, never a new Start from step 0.
  const refusedResume = trainingNarration(trainingNow({ ...base, jobStatus: null, outcome: "refused", outcomeSentence: sentence }), { ...ctx, refusedResume: true });
  assert.equal(refusedResume.what, sentence);
  assert.match(refusedResume.why, /the run keeps every checkpoint it saved\. The ordinary action is Resume, pressed by you; nothing re-admits it on its own\./);
  assert.doesNotMatch(refusedResume.why, /Start again/);
  const oom = trainingNarration(trainingNow({ ...base, jobStatus: null, outcome: "oom", outcomeSentence: "The trainer ran out of memory." }), ctx);
  assert.equal(oom.what, "The trainer ran out of memory.");
});

test("3. the words quote G0's table or this run's own rate, and call a preview what it is", () => {
  const loading = trainingNarration(trainingNow({ ...base, events: [ev("load-text-encoder")] }), ctx);
  assert.match(loading.why, new RegExp(`G0: ${G0_RATES.x121.phases.textEncoderS}`));
  const training = trainingNarration(trainingNow({ ...base, activity: { kind: "training", step: 412, k: null, n: null, t: 1 }, step: 412 }), ctx);
  assert.equal(training.title, "Training · step 412 of 1000");
  assert.match(training.what, /one of Bandwidth's 27 train items/);
  assert.match(training.why, /G0 took 39\.8 s a step at x121/);
  assert.match(trainingNarration(trainingNow({ ...base, activity: { kind: "training", step: 412, k: null, n: null, t: 1 } }), { ...ctx, sPerStep: 41.2 }).why, /about 41\.2 s each \(this run\)/);
  const preview = trainingNarration(trainingNow({ ...base, activity: { kind: "previewing", step: 400, k: 3, n: 4, t: 1 } }), ctx);
  assert.equal(preview.title, "Preview · checkpoint 400 · 3 of 4");
  assert.match(preview.why, /not a Lab take, and it is not judged/);
  const step0 = trainingNarration(trainingNow({ ...base, activity: { kind: "previewing", step: 0, k: 1, n: 4, t: 1 } }), ctx);
  assert.match(step0.what, /untrained model/);
  const stopNow = trainingNarration(trainingNow({ ...base, stopMode: "now" }), ctx);
  assert.match(stopNow.why, /ai-toolkit saves nothing on interrupt/);
});
