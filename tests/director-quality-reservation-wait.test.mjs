import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/*
 * A REVIEW WAITS FOR THE SLOT (Four Seasons take 3, 2026-11-20): after a restart the review's own earlier lease still held
 * the shared heavy-work slot, its refusal text was not in the wait list, and the review was recorded as failed for good.
 * The refusals here are the admission path's own, produced against an isolated ledger, not copies of its wording.
 */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-quality-wait-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "quality-wait.db");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { reserveDirectHeavyGpu } = await import("@/lib/projects/gpu-busy");
const { releaseLtxSlot } = await import("@/lib/comfy/ltx-lock");
const { directorQualityReservationError, reserveDirectorQualitySlot, DirectorQualityDeferredError } = await import("@/lib/qa/director-quality-review-server");

test("a review refused because another holder has the heavy-work slot waits, it does not fail", () => {
  const now = Date.now();
  const earlier = reserveDirectHeavyGpu("quality-before-restart", "Director quality review", now);
  assert.equal(earlier.admitted, true);
  const resumed = reserveDirectHeavyGpu("quality-after-restart", "Director quality review", now + 1000);
  assert.equal(resumed.admitted, false);
  assert.match(resumed.reason, /holds the shared heavy-work slot/);
  const error = directorQualityReservationError(resumed.reason);
  assert.ok(error instanceof DirectorQualityDeferredError, error.message);
  assert.equal(error.code, "quality-review-busy");
  releaseLtxSlot("quality-before-restart");
  assert.equal(reserveDirectHeavyGpu("quality-after-restart", "Director quality review", now + 2000).admitted, true, "it is admitted once the slot is free");
  releaseLtxSlot("quality-after-restart");
});

test("an unverifiable ComfyUI queue is still a refusal, not a wait", () => {
  const error = directorQualityReservationError("ComfyUI queue state could not be verified. Refusing GPU work rather than freeing memory under an unknown workflow.");
  assert.ok(!(error instanceof DirectorQualityDeferredError));
  assert.match(error.message, /^Quality reservation refused:/);
});

test("a review resumed after a restart renews its own lease instead of waiting twenty minutes behind it", async () => {
  // Deploy 159: the dead process's lease under quality-review:<sourceSha> held the slot and a still render waited behind it.
  const queueIdle = async () => ({ safe: true });
  const before = reserveDirectHeavyGpu("quality-review:same-movie", "Director quality review", Date.now());
  assert.equal(before.admitted, true, "the review's lease from before the restart");
  let ran = 0;
  assert.equal(await reserveDirectorQualitySlot("quality-review:same-movie", async () => { ran++; return "reviewed"; }, { inspectQueueSafety: queueIdle }), "reviewed");
  assert.equal(ran, 1);
  const other = reserveDirectHeavyGpu("quality-review:held-by-another", "Director quality review", Date.now());
  assert.equal(other.admitted, true);
  await assert.rejects(reserveDirectorQualitySlot("quality-review:a-different-movie", async () => "never", { inspectQueueSafety: queueIdle }),
    (error) => error instanceof DirectorQualityDeferredError, "another owner's live lease is still waited for");
  releaseLtxSlot("quality-review:held-by-another");
});
