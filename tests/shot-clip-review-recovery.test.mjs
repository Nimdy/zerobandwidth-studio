import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/projects/store";
import { createRenderStageJob, stopLtxReferenceJobAdmission } from "@/lib/projects/gpu-job-store";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { GENERATION_EVIDENCE_EPOCH, recordLtxReferenceHumanVerdict } from "@/lib/receipts/ltx-reference";
import { reviewShotClip } from "@/lib/projects/shot-clip-review-server";
import { ltxReferenceSnapshotV3, ref } from "./helpers.mjs";

// Isolated recorded bytes only; no image/clip generation or worker execution.
async function fixture() {
  const project = await store.createProject({ name: `Synthetic decision recovery ${randomUUID()}` });
  const shot = await store.addShot(project.id, { label: "Synthetic reviewed take" });
  const output = ref(`${randomUUID()}.mp4`, "synthetic-decision-recovery");
  const bytes = Buffer.from("Synthetic recovery evidence, not a rendered film or an artist verdict on Echo.");
  await mkdir(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder), { recursive: true });
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder, output.filename), bytes);
  const run = createRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference",
    referenceSnapshot: ltxReferenceSnapshotV3({ projectId: project.id, shotId: shot.id }) });
  const artifactSha256 = createHash("sha256").update(bytes).digest("hex");
  appendGenerationReceiptEvidence({ runId: run.id, evidenceEpoch: GENERATION_EVIDENCE_EPOCH, eventKey: "output-artifact:terminal",
    link: "output-artifact", state: "present", payload: { contractVersion: 1, artifactId: `sha256:${artifactSha256}`,
      sha256: artifactSha256, byteLength: bytes.length, mediaKind: "video", locator: output } });
  stopLtxReferenceJobAdmission(run);
  await store.updateShot(project.id, shot.id, { keyframe: ref("preserved-opening.png"), clip: output,
    clipRunId: run.id, output, status: "completed", stage: "done" });
  return { projectId: project.id, shotId: shot.id, expectedTake: { clip: output, clipRunId: run.id },
    expectedArtifactSha256: artifactSha256, eventKey: `human-verdict:synthetic:${randomUUID()}`, note: "Synthetic review only." };
}
const current = async f => (await store.getProjectReadOnly(f.projectId)).shots.find(shot => shot.id === f.shotId);
const events = f => readGenerationReceipt(f.expectedTake.clipRunId).history.filter(event => event.link === "human-verdict" && event.state === "present");
async function receiptOnly(f, verdict) {
  await recordLtxReferenceHumanVerdict({ runId: f.expectedTake.clipRunId, output: f.expectedTake.clip, verdict,
    note: f.note, eventKey: f.eventKey, expectedArtifactSha256: f.expectedArtifactSha256,
    expectedResource: { projectId: f.projectId, shotId: f.shotId } });
}

test("KEEP recovers a receipt-before-approval interruption without another verdict", async () => {
  const f = await fixture(), before = await current(f);
  await receiptOnly(f, "approved");
  assert.equal((await current(f)).status, "completed");
  const result = await reviewShotClip({ ...f, verdict: "approved" });
  assert.equal(result.outcome, "replayed");
  assert.equal(result.shot.status, "approved");
  assert.equal(result.shot.review.verdict, "keep");
  assert.deepEqual(result.shot.keyframe, before.keyframe);
  assert.deepEqual(result.shot.clip, before.clip);
  assert.equal(result.shot.seed, before.seed);
  assert.equal(events(f).length, 1);
  await reviewShotClip({ ...f, verdict: "approved" });
  assert.deepEqual(await current(f), result.shot, "a fully reconciled replay must not rewrite the Shot");
});

test("REJECT recovers a receipt-before-review interruption and preserves the media", async () => {
  const f = await fixture(), before = await current(f);
  await receiptOnly(f, "rejected");
  const result = await reviewShotClip({ ...f, verdict: "rejected" });
  assert.equal(result.outcome, "replayed");
  assert.equal(result.shot.review.verdict, "reshoot");
  assert.equal(result.shot.review.notes, f.note);
  assert.deepEqual(result.shot.clip, before.clip);
  assert.deepEqual(result.shot.keyframe, before.keyframe);
  assert.equal(events(f).length, 1);
  await reviewShotClip({ ...f, verdict: "rejected" });
  assert.deepEqual(await current(f), result.shot);
});

test("a new KEEP supersedes the old reshoot review while an old REJECT replay cannot undo it", async () => {
  const f = await fixture();
  await reviewShotClip({ ...f, verdict: "rejected" });
  const keep = { ...f, eventKey: `human-verdict:synthetic:${randomUUID()}`, note: "Synthetic later KEEP." };
  await reviewShotClip({ ...keep, verdict: "approved" });
  const approved = await current(f);
  assert.equal(approved.status, "approved");
  assert.equal(approved.review.verdict, "keep", "an older manual reshoot must not contradict the new explicit KEEP");
  assert.equal(events(f).at(-1).payload.verdict, "approved");
  await reviewShotClip({ ...f, verdict: "rejected" });
  assert.deepEqual(await current(f), approved);
  assert.equal(events(f).length, 2);
});

test("a newer manual review survives reconciliation of an older receipt decision", async () => {
  const f = await fixture();
  await receiptOnly(f, "approved");
  const event = events(f)[0];
  await store.saveShotReview(f.projectId, f.shotId, { verdict: "reshoot", notes: "Synthetic later manual decision.",
    clipFilename: f.expectedTake.clip.filename, at: new Date(Date.parse(event.recordedAt) + 1000).toISOString() });
  const before = await current(f);
  await reviewShotClip({ ...f, verdict: "approved" });
  assert.deepEqual(await current(f), before);
  assert.equal(events(f).length, 1);
});
