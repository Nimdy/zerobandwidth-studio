import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/projects/store";
import * as review from "@/lib/projects/shot-clip-review-server";
import { createRenderStageJob, stopLtxReferenceJobAdmission } from "@/lib/projects/gpu-job-store";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { GENERATION_EVIDENCE_EPOCH, recordLtxReferenceHumanVerdict } from "@/lib/receipts/ltx-reference";
import { ltxReferenceSnapshotV3, ref } from "./helpers.mjs";

// Disposable recorded bytes only. No worker, model or GPU execution.
async function fixture() {
  const project = await store.createProject({ name: `Synthetic review provenance ${randomUUID()}` });
  const shot = await store.addShot(project.id, { label: "Synthetic moving light" });
  const output = ref(`${randomUUID()}.mp4`, "synthetic-review-provenance");
  const bytes = Buffer.from("Synthetic attribution evidence; not a real film or an owner's visual verdict.");
  await mkdir(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder), { recursive: true });
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder, output.filename), bytes);
  const run = createRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference",
    referenceSnapshot: ltxReferenceSnapshotV3({ projectId: project.id, shotId: shot.id }) });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  appendGenerationReceiptEvidence({ runId: run.id, evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "output-artifact:terminal", link: "output-artifact", state: "present",
    payload: { contractVersion: 1, artifactId: `sha256:${sha256}`, sha256, byteLength: bytes.length, mediaKind: "video", locator: output } });
  stopLtxReferenceJobAdmission(run);
  await store.updateShot(project.id, shot.id, { keyframe: ref("preserved-opening.png"), clip: output,
    clipRunId: run.id, output, status: "completed", stage: "done" });
  return { projectId: project.id, shotId: shot.id, expectedTake: { clip: output, clipRunId: run.id },
    expectedArtifactSha256: sha256, eventKey: `human-verdict:synthetic:${randomUUID()}`, note: "Synthetic framing observation." };
}
const current = async f => (await store.getProjectReadOnly(f.projectId)).shots.find(shot => shot.id === f.shotId);
const receipt = f => readGenerationReceipt(f.expectedTake.clipRunId);
const verdicts = f => receipt(f).history.filter(event => event.link === "human-verdict" && event.state === "present");
async function rejected(f) { await review.reviewShotClip({ ...f, verdict: "rejected" }); return verdicts(f).at(-1); }
const correction = (f, prior) => ({ projectId: f.projectId, shotId: f.shotId, expectedTake: f.expectedTake,
  expectedArtifactSha256: f.expectedArtifactSha256, expectedVerdictEventId: prior.eventId,
  eventKey: `human-verdict:synthetic-correction:${randomUUID()}`, sourceMessageId: randomUUID(),
  reason: "This was a delegated agent film review, not the owner's personal visual verdict." });

test("explicit agent review remains distinct while omitted actor preserves legacy human attribution", async () => {
  const f = await fixture();
  await review.reviewShotClip({ ...f, verdict: "rejected", actor: "agent" });
  assert.equal(verdicts(f).at(-1).payload.actor, "agent");
  const human = await fixture();
  await review.reviewShotClip({ ...human, verdict: "rejected" });
  assert.equal(verdicts(human).at(-1).payload.actor, "human");
});

test("reattribution appends an exact linked correction without rewriting the original decision or Shot", async () => {
  const f = await fixture(), prior = await rejected(f), input = correction(f, prior), before = await current(f);
  const result = await review.correctShotClipReviewAttribution(input);
  const events = verdicts(f), latest = events.at(-1);
  assert.equal(result.outcome, "corrected");
  assert.equal(result.eventId, latest.eventId);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], prior, "immutable original human attribution remains as evidence of the mistake");
  assert.equal(latest.payload.actor, "agent");
  assert.equal(latest.payload.verdict, prior.payload.verdict);
  assert.equal(latest.payload.note, prior.payload.note);
  assert.equal(latest.payload.artifactSha256, prior.payload.artifactSha256);
  assert.deepEqual(latest.payload.attributionCorrection, { eventId: prior.eventId, reason: input.reason, sourceMessageId: input.sourceMessageId });
  assert.deepEqual(await current(f), before, "attribution correction must not save or accept the Shot");
  await review.correctShotClipReviewAttribution(input);
  assert.equal(verdicts(f).length, 2, "exact request replay appends nothing twice");
  assert.deepEqual(await current(f), before);
});

test("correction cannot change the verdict or note, target an unknown event, or supersede a later decision", async () => {
  const f = await fixture(), prior = await rejected(f), input = correction(f, prior);
  const raw = { runId: f.expectedTake.clipRunId, output: f.expectedTake.clip,
    actor: "agent", expectedArtifactSha256: f.expectedArtifactSha256, eventKey: input.eventKey,
    expectedResource: { projectId: f.projectId, shotId: f.shotId },
    attributionCorrection: { eventId: prior.eventId, reason: input.reason, sourceMessageId: input.sourceMessageId } };
  await assert.rejects(recordLtxReferenceHumanVerdict({ ...raw, verdict: "approved", note: f.note }), /same|verdict|decision/i);
  await assert.rejects(recordLtxReferenceHumanVerdict({ ...raw, verdict: "rejected", note: "invented review" }), /same|note|decision/i);
  await assert.rejects(review.correctShotClipReviewAttribution({ ...input, expectedVerdictEventId: "0".repeat(64) }), /event|current|unknown/i);
  assert.equal(verdicts(f).length, 1);
  await review.reviewShotClip({ ...f, eventKey: `human-verdict:synthetic:${randomUUID()}`, verdict: "approved", note: "Synthetic later owner review." });
  const before = await current(f);
  await assert.rejects(review.correctShotClipReviewAttribution(input), /latest|current|changed/i);
  assert.equal(verdicts(f).length, 2);
  assert.deepEqual(await current(f), before);
});

test("correction refuses changed source bytes, Run identity and busy work before appending", async () => {
  for (const change of ["bytes", "run", "busy"]) {
    const f = await fixture(), prior = await rejected(f), input = correction(f, prior);
    if (change === "bytes") await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, f.expectedTake.clip.subfolder, f.expectedTake.clip.filename), "different bytes");
    if (change === "run") await store.updateShot(f.projectId, f.shotId, { clipRunId: randomUUID() });
    if (change === "busy") await store.updateShot(f.projectId, f.shotId, { status: "queued", promptId: randomUUID() });
    await assert.rejects(review.correctShotClipReviewAttribution(input), /changed|current|finish|busy|bytes|hash|Receipt/i);
    assert.equal(verdicts(f).length, 1, change);
  }
});

test("an old correction replay cannot roll back a newer owner decision", async () => {
  const f = await fixture(), prior = await rejected(f), input = correction(f, prior);
  await review.correctShotClipReviewAttribution(input);
  await review.reviewShotClip({ ...f, eventKey: `human-verdict:synthetic:${randomUUID()}`, verdict: "approved", note: "Synthetic subsequent owner KEEP." });
  const before = await current(f), latest = verdicts(f).at(-1);
  const result = await review.correctShotClipReviewAttribution(input);
  assert.equal(result.outcome, "replayed");
  assert.equal(verdicts(f).length, 3);
  assert.deepEqual(verdicts(f).at(-1), latest);
  assert.deepEqual(await current(f), before);
});
