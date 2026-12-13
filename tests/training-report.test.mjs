import { test } from "node:test";
import assert from "node:assert/strict";
const { projectTrainingReport } = await import("@/lib/training/training-report");
const { TRAINING_RECIPES } = await import("@/lib/training/training-recipes");
const recipe = TRAINING_RECIPES.find((r) => r.id === "ltx25-subject-stills-v2");
const SHA = "a".repeat(64), DATA = "b".repeat(64), RECIPE = "c".repeat(64);
export function reportRun(status = "succeeded") {
  return { runId: "11111111-2222-4333-8444-555555555555", subjectId: "subject", subjectName: "Person", setId: "set", setDigest: DATA, recipeId: recipe.id, recipeDigest: RECIPE, recipe, status,
    manifest: { items: [{ position: 1, kind: "take-frame", role: "train", bytesSha256: "d".repeat(64), caption: "exact words", source: { runId: "source" } }, { position: 2, kind: "take-frame", role: "held-out", source: {} }] },
    record: { attempts: [{ jobId: "job", launch: { launchId: "L", scriptSha256: SHA }, outcome: status === "succeeded" ? "completed" : "stopped", steps: status === "succeeded" ? 1000 : 450, exitCode: 0,
      memory: { samples: 4, startGiB: 100, minGiB: 50, availableGiB: 80, poolDropGiB: 50, swapUsedDeltaGiB: 0, rssPeakGiB: 25 }, timing: { loadS: 3, sPerStepMedian: 4, lastStepS: 10 } }],
      checkpoints: [{ file: "lora.safetensors", step: null, sha256: SHA, byteLength: 123, keys: 960, keysMatchReference: true }],
      streams: { files: { memory: { path: "/private/data", rows: 4, sha256: SHA } }, lossSeries: { launches: ["old", "L"], points: [[0, 500, 99, 0.1, 1], [1, 1, 0.8, 0.1, 1], [1, 2, 0.6, 0.1, 1], [1, 3, 0.4, 0.1, 1], [1, 4, 0.2, 0.1, 1]] }, samples: [] } },
    previewPlan: null, previewPlanDigest: null };
}

test("finished report preserves exact checkpoint and per-launch loss; no single identity score or historical audit backfill", () => {
  const run = reportRun(), before = JSON.stringify(run);
  const report = projectTrainingReport(run, [], [{ jobId: "job", startedAt: "2026-09-30T00:00:00Z", finishedAt: "2026-09-30T00:00:20Z" }]);
  assert.equal(report.checkpoint.sha256, SHA); assert.equal(report.checkpoint.step, 1000); assert.equal(report.checkpoint.stepSource, "completed-run-final");
  assert.deepEqual(report.attempts[0].loss, { count: 4, first: 0.8, last: 0.2, windowSize: 2, firstWindowMean: 0.7, lastWindowMean: 0.30000000000000004 });
  assert.equal(report.attempts[0].elapsedSeconds, 20); assert.equal(report.attempts[0].memory.swapUsedDeltaGiB, 0);
  assert.equal(report.dataset.train, 1); assert.equal(report.dataset.heldOut, 1); assert.equal(report.dataset.frozenAudit.status, "not-recorded-at-start");
  assert.equal(report.evaluation.aggregateScore, null); assert.equal(report.evaluation.coverage, null);
  assert.equal(report.attempts[0].memory.gaps, null); assert.ok(!JSON.stringify(report).includes("/private/data")); assert.equal(JSON.stringify(run), before);
});

test("interrupted final file does not pretend it reached the target; missing telemetry stays null", () => {
  const run = reportRun("stopped"); delete run.record.attempts[0].memory; delete run.record.streams.lossSeries;
  const report = projectTrainingReport(run, []);
  assert.equal(report.checkpoint.step, null); assert.equal(report.checkpoint.stepSource, "unrecorded");
  assert.equal(report.attempts[0].memory.minAvailableGiB, null); assert.equal(report.attempts[0].loss.last, null); assert.equal(report.attempts[0].loss.windowSize, 0);
});

test("registry state requires exact run/set/recipe provenance; existing judgments and coverage survive", () => {
  const run = reportRun(); const adapter = { sha256: SHA, state: "available", stateReason: "Reviewed", provenance: { trainingRunId: run.runId, datasetSha256: DATA, recipeSha256: RECIPE, checkpointStep: 1000 } };
  const evaluation = { coverage: { completedTakes: 2, distinctSeeds: 1, controlledStrengthPairs: 1, judgedPairs: 1 }, judgments: [{ verdictId: "artist", runA: "A", runB: "B", note: "exact words" }], limits: ["bounded"], checkpoint: { sha256: SHA } };
  const report = projectTrainingReport(run, [adapter], [], evaluation);
  assert.equal(report.checkpoint.adapter.state, "available"); assert.deepEqual(report.evaluation.judgments, evaluation.judgments); assert.deepEqual(report.evaluation.coverage, evaluation.coverage);
  adapter.provenance.datasetSha256 = "e".repeat(64);
  assert.equal(projectTrainingReport(run, [adapter]).checkpoint.adapter, null);
});

test("set face facts only belong to the frozen matching bytes, never to another set or recipe", () => {
  const run = reportRun(); run.record.setAudit = { status: "current", auditSha256: SHA, report: { setId: run.setId, setDigest: DATA, recipeDigest: RECIPE, items: [{ status: "measured", faces: [{ confidence: 0.9 }] }, { status: "no-face", faces: [] }] } };
  const report = projectTrainingReport(run, []); assert.equal(report.dataset.frozenAudit.detectedFaces, 1); assert.equal(report.dataset.frozenAudit.unknownItems, 1);
  run.record.setAudit.report.recipeDigest = "e".repeat(64);
  assert.equal(projectTrainingReport(run, []).dataset.frozenAudit.detectedFaces, null);
});

test("loss curve: the recorded loss in at most 48 equal step buckets, a resume's discarded steps left out, nothing invented", async () => {
  const { lossCurve, LOSS_CURVE_BUCKETS } = await import("@/lib/training/training-report");
  /* The fixture's "old" launch drew step 500 before launch L restarted from step 1: that step is discarded, as the live chart greys it. */
  assert.deepEqual(projectTrainingReport(reportRun(), []).loss.curve, [0.8, 0.6, 0.4, 0.2].map((loss, i) => ({ step: i + 1, loss, fromStep: i + 1, toStep: i + 1, points: 1 })));
  /* 2,000 steps in 48 equal buckets of the plain mean: every point counted once, in step order, unsorted rows sorted. */
  const long = Array.from({ length: 2000 }, (_, i) => [0, 2000 - i, (2000 - i) / 1000, 1e-4, 4]);
  const curve = lossCurve(long);
  assert.equal(LOSS_CURVE_BUCKETS, 48); assert.equal(curve.length, 48);
  assert.equal(curve.reduce((n, b) => n + b.points, 0), 2000);
  assert.equal(curve[0].fromStep, 1); assert.equal(curve.at(-1).toStep, 2000);
  assert.ok(curve.every((b, i) => i === 0 || b.fromStep === curve[i - 1].toStep + 1), "buckets are contiguous and never overlap");
  for (const b of curve) assert.ok(Math.abs(b.loss - (b.fromStep + b.toStep) / 2000) < 1e-12, "each bucket is the mean of its own points");
  /* A later launch resuming at step 6 replaces the earlier launch's steps 6-10; a missing or non-finite loss is skipped. */
  const resumed = [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((s) => [0, s, 9, 1e-4, 4]), ...[6, 7, 8].map((s) => [1, s, 1, 1e-4, 4]), [1, 9, null, 1e-4, 4], [1, 10, "0.5", 1e-4, 4]];
  assert.deepEqual(lossCurve(resumed).map((b) => [b.step, b.loss]), [[1, 9], [2, 9], [3, 9], [4, 9], [5, 9], [6, 1], [7, 1], [8, 1]]);
  assert.deepEqual(lossCurve([]), []); assert.deepEqual(lossCurve([[0, 1, null, 0, 0]]), []);
  const run = reportRun(); delete run.record.streams.lossSeries; assert.deepEqual(projectTrainingReport(run, []).loss.curve, []);
});
