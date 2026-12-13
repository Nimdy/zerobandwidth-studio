/**
 * THE TAKE PROPOSAL LEADS (owner's Film, 2026-12-01). "Make another take of Shot 11" was answered with four paragraphs of
 * an empty, inconclusive coverage review before the take. The proposal now comes first and the coverage review it carries
 * after it: one plain line when it completed with nothing to flag, the review's whole text otherwise.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { qualityReviewCoverageNote, qualityReviewText } = await import("@/lib/director/quality-review-server");
const reading = (report, fields = {}) => ({ stale: false, status: "inconclusive", phase: "done", scope: "coverage", report, feedback: null, error: null, ...fields });
const report = (fields = {}) => ({ findings: [], frames: [], omissions: ["56 evidence omission(s) remain"], shots: [], ...fields });

test("an empty completed coverage review is one plain line that says what it read; anything else keeps the review's whole text", () => {
  assert.equal(qualityReviewCoverageNote(reading(report())), "A coverage review of the film's plan alongside this proposal found nothing to flag; it read the plan, not the pictures.");
  assert.equal(qualityReviewCoverageNote(reading(report({ frames: [{ id: "f1" }, { id: "f2" }] }))),
    "A coverage review of the film alongside this proposal found nothing to flag in 2 sampled frames; sampling does not qualify the whole movie.");
  const finding = { id: "x", shotIds: [], evidenceFrameIds: [], classification: "continuity", observed: "Shot 3 jumps." };
  for (const busy of [reading(report({ findings: [finding] })), reading(null, { status: "queued" }), reading(report(), { stale: true }),
    reading(report({ stopped: { reason: "reader-stopped", atPass: 2, plannedPasses: 5, notRun: 3 } }))]) {
    assert.equal(qualityReviewCoverageNote(busy), qualityReviewText(busy));
  }
});
