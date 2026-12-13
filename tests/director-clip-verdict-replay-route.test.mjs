/**
 * P2 — A REPLAYED CLIP DECISION THAT A NEWER ONE SUPERSEDED IS SAID AS SUCH (docs/DIRECTOR_FOUNDATION.md, "replayed
 * superseded clip verdict"). A KEEP request whose verdict was written but whose reply was lost (the process died before
 * it) is replayed after the artist REJECTED the same take. The clip owner never records the replay again and the REJECT
 * keeps standing; the reply used to say "Your KEEP decision … is recorded" over a Recorded line confirming nothing. Now
 * the confirmation and the outcome both say: this request replays an earlier one; the original KEEP (its time) is
 * superseded by a newer decision; the current decision is REJECT (whose, when). The original receipt event and the
 * current decision are preserved, and nothing is recorded again. A receipt that cannot be read again is said as unread.
 *
 * Through the real Director route, with the real production owner and the real outcome reads, wrapped only to lose the
 * first acknowledgement (the owner runs to completion, then the turn never finishes) and to fail the receipt read. No
 * model, GPU or network is reached.
 */
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ltxReferenceSnapshotV3, ref } from "./helpers.mjs";

process.env.BRAIN_URL = "http://brain.test";
const store = await import("@/lib/projects/store");
const { createRenderStageJob, stopLtxReferenceJobAdmission } = await import("@/lib/projects/gpu-job-store");
const { appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { GENERATION_EVIDENCE_EPOCH } = await import("@/lib/receipts/ltx-reference");
const realProduction = await import("@/lib/director/production-commands");
const realOutcome = await import("@/lib/director/command-outcome-server");
const { directorTurnOutcomeLines } = await import("@/lib/director/turn-outcome");

/* What the wrappers do: lose the acknowledgement after the owner ran, or fail the receipt read after the owner returned. */
const mode = { lose: null, failRead: false };
const unreadable = () => { throw new Error("The receipt store is unavailable."); };
mock.module("@/lib/director/production-commands", { namedExports: { ...realProduction,
  executeDirectorProductionCommand: async (input, overrides = {}) => {
    if (mode.lose) {
      const lost = mode.lose; mode.lose = null;
      try { lost.resolve(await realProduction.executeDirectorProductionCommand(input, overrides)); } catch (error) { lost.reject(error); }
      return new Promise(() => {});
    }
    return realProduction.executeDirectorProductionCommand(input, mode.failRead ? { ...overrides, readReceipt: unreadable } : overrides);
  } } });
mock.module("@/lib/director/command-outcome-server", { namedExports: { ...realOutcome,
  directorCommandOutcomeAfter: (input, readers = {}) => realOutcome.directorCommandOutcomeAfter(input, mode.failRead ? { ...readers, receipt: unreadable } : readers) } });
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const claims = outcome => outcome?.statements.map(row => [row.claim, row.text]);
function offline(context) {
  context.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    if (String(url).startsWith("http://127.0.0.1:8188/")) return new Response("unavailable", { status: 503 });
    throw new TypeError("fetch failed");
  });
}

/* Disposable receipt-bound clip bytes: no artist's footage, model or worker. */
async function clipFixture() {
  const project = await store.createProject({ name: `Replayed verdict ${randomUUID()}` });
  const shot = await store.addShot(project.id, { label: "Synthetic moving light" });
  const output = ref(`${randomUUID()}.mp4`, "synthetic-replayed-verdict");
  const bytes = Buffer.from(`Synthetic clip for the replay test ${randomUUID()}; not rendered footage.`);
  await mkdir(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder), { recursive: true });
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder, output.filename), bytes);
  const run = createRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference",
    referenceSnapshot: ltxReferenceSnapshotV3({ projectId: project.id, shotId: shot.id }) });
  const artifactSha256 = createHash("sha256").update(bytes).digest("hex");
  appendGenerationReceiptEvidence({ runId: run.id, evidenceEpoch: GENERATION_EVIDENCE_EPOCH, eventKey: "output-artifact:terminal",
    link: "output-artifact", state: "present", payload: { contractVersion: 1, artifactId: `sha256:${artifactSha256}`,
      sha256: artifactSha256, byteLength: bytes.length, mediaKind: "video", locator: output } });
  stopLtxReferenceJobAdmission(run);
  await store.updateShot(project.id, shot.id, { keyframe: ref("preserved-opening.png"), clip: output, clipRunId: run.id, output, status: "completed", stage: "done" });
  const command = verdict => ({ kind: "record-clip-verdict", shotId: shot.id, runId: run.id, output, artifactSha256, verdict });
  const context = { params: Promise.resolve({ projectId: project.id }) };
  const keep = { text: "Keep Shot 1 clip.", shotId: shot.id, requestId: `keep-${randomUUID()}`, command: command("approved") };
  return { project, shot, runId: run.id, artifactSha256, command, context, keep };
}
const verdictEvents = runId => readGenerationReceipt(runId).history.filter(event => event.link === "human-verdict" && event.state === "present");
const when = iso => ` on ${iso.slice(0, 10)} at ${iso.slice(11, 16)} UTC`;

/** KEEP is written and its acknowledgement lost; then, unless `newer` is false, the artist REJECTs the same take. */
async function keepLostThenRejected(f, { newer = true } = {}) {
  let lost;
  const written = new Promise((resolve, reject) => { lost = { resolve, reject }; });
  mode.lose = lost;
  void POST(post(f.keep), f.context);
  await written;
  assert.equal(verdictEvents(f.runId).length, 1, "precondition: the KEEP was written before the acknowledgement was lost");
  if (newer) {
    const rejected = await POST(post({ text: "Reject Shot 1 clip.", shotId: f.shot.id, requestId: `reject-${randomUUID()}`, command: f.command("rejected") }), f.context);
    assert.equal(rejected.status, 200, (await rejected.clone().json()).error);
  }
  const [keep, reject] = verdictEvents(f.runId);
  return { keep, reject, shotBefore: (await store.getProjectReadOnly(f.project.id)).shots[0] };
}

test("a replayed KEEP that a newer REJECT superseded says so, in the confirmation and the outcome alike, and records nothing again", async context => {
  offline(context);
  const f = await clipFixture(), { keep, reject, shotBefore } = await keepLostThenRejected(f);
  assert.equal(shotBefore.review.verdict, "reshoot", "precondition: the REJECT is the current decision");
  const response = await POST(post(f.keep), f.context);
  const body = await response.json();
  assert.equal(response.status, 200, body.error);
  const text = body.assistantMessage.text;
  assert.equal(text, "This request replays an earlier one; nothing was recorded again. "
    + `Your KEEP decision on Shot 1's clip, recorded${when(keep.recordedAt)}, is superseded by a newer decision. `
    + `The current decision on Shot 1's clip is REJECT, by you, recorded${when(reject.recordedAt)}. `
    + "No image, replacement Run or other artist decision was submitted.");
  assert.doesNotMatch(text, /KEEP decision on Shot 1's clip is recorded/, "never \"recorded\" as if the KEEP stood");
  const outcome = body.assistantMessage.conversation.outcome;
  assert.deepEqual(claims(outcome), [
    ["superseded", `Your KEEP decision on Shot 1's clip, recorded${when(keep.recordedAt)}, is superseded by a newer decision.`],
    ["current", `The current decision on Shot 1's clip is REJECT, by you, recorded${when(reject.recordedAt)}.`]]);
  const basis = statement => outcome.evidence.filter(row => statement.evidence.includes(row.id)).map(row => row.source.ref);
  assert.deepEqual(basis(outcome.statements[0]), [keep.eventId], "the superseded statement rests on the original receipt event");
  assert.deepEqual(basis(outcome.statements[1]), [reject.eventId], "the current statement rests on the newer event");
  assert.deepEqual(directorTurnOutcomeLines(outcome, null, text), { recorded: "Recorded · confirmed in the records", unread: null }, "the Recorded line confirms the text");
  /* Preserved: the original event, the current decision, and no third event. */
  assert.deepEqual(verdictEvents(f.runId).map(event => [event.eventId, event.payload.verdict]), [[keep.eventId, "approved"], [reject.eventId, "rejected"]]);
  assert.deepEqual((await store.getProjectReadOnly(f.project.id)).shots[0], shotBefore, "the Shot keeps the REJECT");
  assert.deepEqual(body.operation.replay.superseded, true);
  /* Replayed again, now complete: the same stored reply. */
  const again = await (await POST(post(f.keep), f.context)).json();
  assert.equal(again.replayed, true);
  assert.equal(again.assistantMessage.id, body.assistantMessage.id);
  assert.equal(again.assistantMessage.text, text);
});

test("a replayed KEEP that still stands says it is recorded, when, and that this request recorded nothing again", async context => {
  offline(context);
  const f = await clipFixture(), { keep } = await keepLostThenRejected(f, { newer: false });
  const body = await (await POST(post(f.keep), f.context)).json();
  assert.ok(body.assistantMessage.text.startsWith(`Your KEEP decision on Shot 1's clip is recorded. It was recorded${when(keep.recordedAt)}; this request replays it, and nothing was recorded again. `),
    body.assistantMessage.text);
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["accepted", "Your KEEP decision on Shot 1's clip is recorded."]]);
  assert.equal(verdictEvents(f.runId).length, 1);
});

test("when the receipt cannot be read again, the current decision is said to be unread, never invented", async context => {
  offline(context);
  const f = await clipFixture();
  await keepLostThenRejected(f);
  mode.failRead = true;
  try {
    const body = await (await POST(post(f.keep), f.context)).json();
    assert.equal(body.assistantMessage.text, "This request replays an earlier one; nothing was recorded again. The current decision on Shot 1's clip could not be read, "
      + "so whether your KEEP decision still stands is not known. No image, replacement Run or other artist decision was submitted.");
    assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["unknown", "The records could not be read to confirm that the replayed clip decision is the current one."]]);
    assert.equal(verdictEvents(f.runId).length, 2, "nothing recorded again");
  } finally { mode.failRead = false; }
});
