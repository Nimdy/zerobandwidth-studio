/**
 * READING THE STREAMS (Training Studio B14, issue #181), pure: step times
 * with saves and previews left out, the seams and discarded steps of a
 * resume, and the memory and nvidia-smi series bucketed by their extremes,
 * never an average.
 *
 * Break-tested 2026-09-28, each by hand, seen red, restored:
 *   - memory buckets averaging MemAvailable instead of keeping its least:
 *     test 3 fails (the dip to 7.6 GiB disappears);
 *   - stepDurations keeping a step whose interval held a save: test 1 fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { stepDurations, discardedSteps, memoryPoints, nvsmiPoints, replayBucketMs, medianStillSeconds, doneSteps } = await import("@/lib/training/training-live");

const row = (launchId, step, t, dt, loss = 0.4) => ({ launchId, t, at: new Date(Date.parse("2026-09-28T20:00:00Z") + t * 1000).toISOString(), step, loss, lr: 1e-4, dt });
const ev = (launchId, kind, t, step) => ({ launchId, seq: 0, t, at: "", kind, step });

test("1. step times: a launch's own, with its first step and every step that held a save or a preview left out", () => {
  const series = [row("A", 1, 10, null), row("A", 2, 14, 4), row("A", 3, 18, 4), row("A", 4, 40, 22), row("A", 5, 44, 4), row("B", 6, 5, null), row("B", 7, 9, 4)];
  const events = [ev("A", "save-start", 20, 3), ev("A", "samples-done", 39, 3), ev("B", "save-start", 7, 6)];
  assert.deepEqual(stepDurations(series, events, "A"), [4, 4, 4], "step 4 held a save and previews: a pause, not a slow step");
  assert.deepEqual(stepDurations(series, events, "B"), [], "B's only timed step held B's save");
  assert.deepEqual(doneSteps(events).sampled, new Set([3]));
});

test("2. a resume: its seam, and the steps the earlier launch ran and then threw away", () => {
  const series = [row("A", 399, 1, 4), row("A", 400, 5, 4), row("A", 401, 9, 4), row("A", 412, 50, 4), row("B", 401, 3, null), row("B", 402, 7, 4)];
  const { seams, discarded } = discardedSteps(series);
  assert.deepEqual(seams.map((seam) => [seam.launchId, seam.fromStep]), [["B", 400]]);
  assert.deepEqual([...discarded].sort(), ["A:401", "A:412"]);
});

test("3. memory: 1 Hz for the last 30 minutes, 10 s buckets before, the least available and the most resident, in MiB", () => {
  const start = Date.parse("2026-09-28T20:00:00Z");
  const rows = [];
  for (let s = 0; s < 3600; s += 1) {
    rows.push({ at: new Date(start + s * 1000).toISOString(), memAvailable: (s === 125 ? 7.6 : 50) * 1024 ** 3, rss: (s === 127 ? 110 : 100) * 1024 ** 3, swapFree: 16 * 1024 ** 3, memTotal: 121.7 * 1024 ** 3, launchId: "A" });
  }
  const points = memoryPoints(rows, { rawWindowMs: 30 * 60_000, bucketMs: 10_000 });
  const old = points.filter((point) => point.samples > 1);
  const raw = points.filter((point) => point.samples === 1);
  assert.equal(raw.length, 1801, "the last 30 minutes, every second");
  assert.equal(old.length, 180, "the first 30 minutes in 10 s buckets");
  const dip = old.find((point) => point.at === new Date(start + 120_000).toISOString());
  assert.equal(dip.memAvailableMiB, 7.6 * 1024, "the dip survives the bucket");
  assert.equal(dip.rssMiB, 110 * 1024, "and the peak");
  assert.equal(dip.samples, 10);
  assert.equal(dip.memTotalMiB, Math.round(121.7 * 1024 * 10) / 10);
});

test("4. nvidia-smi: the most trainer memory per bucket; an error line is kept; Replay's bucket", () => {
  const start = Date.parse("2026-09-28T20:00:00Z");
  const rows = [0, 1, 2, 3].map((s) => ({ at: new Date(start + s * 1000).toISOString(), trainerUsedMiB: s === 2 ? 40540 : 40000, gpuUtilPct: 90, gpuTempC: 60 + s, gpuPowerW: 40, error: s === 1 ? "TimeoutExpired" : null }));
  const [bucket, last] = nvsmiPoints(rows, { rawWindowMs: 0, bucketMs: 10_000 });
  assert.deepEqual([bucket.trainerUsedMiB, bucket.gpuTempC, bucket.error, bucket.samples], [40540, 62, "TimeoutExpired", 3], "seconds 0-2 in one bucket, their extremes");
  assert.deepEqual([last.gpuTempC, last.samples], [63, 1], "the newest sample always stands as itself");
  assert.equal(replayBucketMs("2026-09-28T08:00:00Z", "2026-09-28T20:41:00Z"), Math.ceil((12 * 3600 + 41 * 60) * 1000 / 4000));
  assert.equal(replayBucketMs("2026-09-28T08:00:00Z", "2026-09-28T08:10:00Z"), 10_000, "never finer than 10 s");
  assert.equal(medianStillSeconds([{ renderS: 120 }, { renderS: 150 }, { renderS: null }, { renderS: 130 }]), 130);
});
