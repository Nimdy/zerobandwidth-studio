import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/projects/store";
import { appendDirectorMessage } from "@/lib/projects/director";
import { createRenderStageJob, stopLtxReferenceJobAdmission } from "@/lib/projects/gpu-job-store";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { GENERATION_EVIDENCE_EPOCH } from "@/lib/receipts/ltx-reference";
import { ltxReferenceSnapshotV3, ref } from "./helpers.mjs";
import { parseDirectorProductionCommand, typedDirectorProductionCommand, executeDirectorProductionCommand } from "@/lib/director/production-commands";

// Disposable receipt-bound bytes only: no artist's image, model or worker.
async function fixture() {
  const project = await store.createProject({ name: `Synthetic clip review ${randomUUID()}` });
  const shot = await store.addShot(project.id, { label: "Synthetic moving light" });
  const output = ref(`${randomUUID()}.mp4`, "synthetic-clip-review");
  const bytes = Buffer.from("Synthetic clip receipt fixture; not rendered footage or an Echo artist verdict.");
  await mkdir(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder), { recursive: true });
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder, output.filename), bytes);
  const run = createRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference",
    referenceSnapshot: ltxReferenceSnapshotV3({ projectId: project.id, shotId: shot.id }) });
  const artifactSha256 = createHash("sha256").update(bytes).digest("hex");
  appendGenerationReceiptEvidence({ runId: run.id, evidenceEpoch: GENERATION_EVIDENCE_EPOCH, eventKey: "output-artifact:terminal",
    link: "output-artifact", state: "present", payload: { contractVersion: 1, artifactId: `sha256:${artifactSha256}`,
      sha256: artifactSha256, byteLength: bytes.length, mediaKind: "video", locator: output } });
  stopLtxReferenceJobAdmission(run);
  await store.updateShot(project.id, shot.id, { keyframe: ref("preserved-opening.png"), clip: output, clipRunId: run.id,
    output, status: "completed", stage: "done" });
  const displayed = { projectId: project.id, shotId: shot.id, runId: run.id, output, artifactSha256 };
  const snapshot = { messages: [], state: { retrieval: { projectId: project.id,
    shots: [{ index: 1, shotId: shot.id, clip: { ref: output, runId: run.id, sha256: artifactSha256, receiptBound: true } }] },
    production: { shots: [{ id: shot.id, index: 1, clip: output, clipRunId: run.id }] } } };
  return { project, shot, displayed, snapshot, output, runId: run.id };
}
const verdicts = runId => readGenerationReceipt(runId).history.filter(event => event.link === "human-verdict" && event.state === "present");
const typed = (f, text, displayed = f.displayed) => typedDirectorProductionCommand(text, f.snapshot, f.shot.id, undefined, displayed);
async function execute(f, command, requestId = randomUUID()) {
  const user = await appendDirectorMessage(f.project.id, { role: "user", shotId: f.shot.id, shotLabel: f.shot.label,
    text: command.verdict === "approved" ? "Keep Shot 1 clip." : "Reject Shot 1 clip." });
  return executeDirectorProductionCommand({ projectId: f.project.id, requestId, userMessageId: user.id, command });
}

test("natural explicit clip review reaches the exact displayed take instead of advisory chat", async () => {
  const f = await fixture();
  for (const text of ["Keep Shot 1 clip.", "Please approve the clip for Shot 1.", "Accept Shot 1 clip."]) {
    const command = typed(f, text);
    assert.ok(command, `${text} must reach the existing clip review authority`);
    assert.equal(command.kind, "record-clip-verdict");
    assert.equal(command.runId, f.runId);
    assert.equal(command.artifactSha256, f.displayed.artifactSha256);
    assert.equal(command.verdict, "approved");
    assert.deepEqual(command.output, f.output);
  }
  assert.equal(typed(f, "Reject Shot 1 clip.").verdict, "rejected");
});

test("clip consent requires a displayed exact take and cannot be inferred from questions or advice", async () => {
  const f = await fixture();
  for (const text of ["yes", "Keep Shot 1", "Should I keep Shot 1 clip?", "I recommend: keep Shot 1 clip.",
    "Do not keep Shot 1 clip.", "Keep Shot 1 clip and Shot 2 clip."]) {
    assert.equal(typed(f, text), null, text);
  }
  assert.throws(() => typedDirectorProductionCommand("Keep Shot 1 clip.", f.snapshot, f.shot.id), /display|review|exact/i);
  assert.throws(() => typed(f, "Keep Shot 1 clip.", { ...f.displayed, projectId: randomUUID() }), /project|changed|display/i);
  assert.throws(() => typed(f, "Keep Shot 1 clip.", { ...f.displayed, runId: randomUUID() }), /Run|changed|display/i);
  assert.throws(() => typed(f, "Keep Shot 1 clip.", { ...f.displayed, artifactSha256: "0".repeat(64) }), /hash|bytes|changed|display/i);
});

test("clip verdict uses the existing approval transition, preserves the opening and replays without duplicate evidence", async () => {
  const f = await fixture(), before = (await store.getProjectReadOnly(f.project.id)).shots[0];
  const command = typed(f, "Keep Shot 1 clip.");
  assert.ok(command);
  assert.deepEqual(parseDirectorProductionCommand(command), command);
  const requestId = randomUUID();
  const done = await execute(f, command, requestId);
  /* Plain names (2026-11-24): the sentence says what was recorded; its Run and bytes are the reply's sources. */
  assert.match(done.text, /^Your KEEP decision on Shot 1's clip is recorded\./);
  assert.ok(!done.text.includes(f.runId) && !done.text.includes(f.displayed.artifactSha256), done.text);
  assert.deepEqual(done.sources.map(row => row.id), [f.runId, f.displayed.artifactSha256]);
  const approved = (await store.getProjectReadOnly(f.project.id)).shots[0];
  assert.equal(approved.status, "approved");
  assert.deepEqual(approved.keyframe, before.keyframe);
  assert.deepEqual(approved.clip, before.clip);
  assert.equal(approved.seed, before.seed);
  assert.equal(verdicts(f.runId).length, 1);
  await execute(f, command, requestId);
  assert.equal(verdicts(f.runId).length, 1);
  assert.deepEqual((await store.getProjectReadOnly(f.project.id)).shots[0], approved);
});

test("a stale or busy clip cannot inherit conversational approval or receive a new verdict", async () => {
  const f = await fixture(), command = typed(f, "Keep Shot 1 clip.");
  assert.ok(command);
  await store.updateShot(f.project.id, f.shot.id, { clipRunId: randomUUID() });
  await assert.rejects(execute(f, command), /changed|stale|current/i);
  assert.equal(verdicts(f.runId).length, 0);
  await store.updateShot(f.project.id, f.shot.id, { clipRunId: f.runId, status: "queued", promptId: randomUUID() });
  await assert.rejects(execute(f, command), /finish|busy|render/i);
  assert.equal(verdicts(f.runId).length, 0);
});

test("changed clip bytes are refused before accepting or rejecting a take", async () => {
  const f = await fixture(), command = typed(f, "Reject Shot 1 clip.");
  assert.ok(command);
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, f.output.subfolder, f.output.filename), "different clip bytes");
  await assert.rejects(execute(f, command), /bytes|hash|changed|Receipt/i);
  assert.equal(verdicts(f.runId).length, 0);
  assert.ok(!(await store.getProjectReadOnly(f.project.id)).shots[0].review);
});

test("reject preserves footage and replaying an older KEEP cannot overwrite the later rejection", async () => {
  const f = await fixture(), keep = typed(f, "Keep Shot 1 clip."), reject = typed(f, "Reject Shot 1 clip.");
  assert.ok(keep); assert.ok(reject);
  const requestId = randomUUID();
  await execute(f, keep, requestId);
  await execute(f, reject);
  const rejected = (await store.getProjectReadOnly(f.project.id)).shots[0];
  assert.equal(rejected.review.verdict, "reshoot");
  assert.deepEqual(rejected.clip, f.output);
  assert.equal(rejected.clipRunId, f.runId);
  assert.equal(readGenerationReceipt(f.runId).links["human-verdict"].latestEvent.payload.verdict, "rejected");
  await execute(f, keep, requestId);
  assert.deepEqual((await store.getProjectReadOnly(f.project.id)).shots[0], rejected);
  assert.equal(verdicts(f.runId).length, 2);
});

async function executeText(f, text, command, requestId = randomUUID()) {
  const user = await appendDirectorMessage(f.project.id, {role:"user",shotId:f.shot.id,shotLabel:f.shot.label,text},undefined,{id:`${requestId}:user`});
  return executeDirectorProductionCommand({projectId:f.project.id,requestId,userMessageId:user.id,command});
}

test("explicit simulated filmmaker entries remain agent reviews through the shared clip owner", async () => {
  const f=await fixture(),text="As the simulated filmmaker, keep Shot 1 clip.";
  const command=typed(f,text);
  assert.ok(command,"ordinary simulated-filmmaker wording must reach the same exact clip owner");
  await executeText(f,text,command);
  const kept=readGenerationReceipt(f.runId).links["human-verdict"].latestEvent;
  assert.equal(kept.payload.actor,"agent","an engineering simulation is not the owner's visual verdict");
  assert.equal(kept.payload.verdict,"approved");
  const rejection="As the simulated filmmaker, reject Shot 1 clip because the full light form disappears.";
  const reject=typed(f,rejection);
  await executeText(f,rejection,reject);
  const rejected=readGenerationReceipt(f.runId).links["human-verdict"].latestEvent;
  assert.equal(rejected.payload.actor,"agent");
  assert.equal(rejected.payload.verdict,"rejected");
  assert.equal(rejected.payload.note,"the full light form disappears.");
  assert.deepEqual((await store.getProjectReadOnly(f.project.id)).shots[0].clip,f.output);
  assert.throws(()=>parseDirectorProductionCommand({...command,actor:"human"}),/unsupported/i,"command metadata cannot promote an agent review to owner approval");
});

test("a mistaken human attribution is corrected append-only against the exact displayed verdict event", async () => {
  const f=await fixture();
  await execute(f,typed(f,"Reject Shot 1 clip."));
  const prior=readGenerationReceipt(f.runId).links["human-verdict"].latestEvent;
  f.snapshot.state.retrieval.shots[0].clip.verdict={eventId:prior.eventId,artifactSha256:f.displayed.artifactSha256,verdict:"rejected",actor:"human"};
  const displayed={...f.displayed,verdictEventId:prior.eventId};
  const text="As the simulated filmmaker, correct Shot 1 clip review attribution to agent; preserve the verdict and history.";
  const command=typed(f,text,displayed);
  assert.ok(command,"the attribution correction must use the conversation's current exact verdict");
  assert.equal(command.kind,"correct-clip-review-attribution");
  assert.equal(command.verdictEventId,prior.eventId);
  const before=await store.getProjectReadOnly(f.project.id),requestId=randomUUID();
  await executeText(f,text,command,requestId);
  const receipt=readGenerationReceipt(f.runId),corrected=receipt.links["human-verdict"].latestEvent;
  assert.equal(corrected.payload.actor,"agent");
  assert.equal(corrected.payload.verdict,prior.payload.verdict);
  assert.equal(corrected.payload.artifactSha256,prior.payload.artifactSha256);
  assert.equal(corrected.payload.note,prior.payload.note);
  assert.ok(receipt.history.some(event=>event.eventId===prior.eventId && event.payload.actor==="human"),"the historical mistake remains auditable");
  assert.equal(verdicts(f.runId).length,2);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id),before,"attribution correction cannot rewrite the Shot or media");
  await executeText(f,text,command,requestId);
  assert.equal(verdicts(f.runId).length,2,"replaying the exact correction appends nothing twice");
  assert.throws(()=>typed(f,text,f.displayed),/verdict|event|display/i);
  assert.throws(()=>typed(f,text,{...displayed,verdictEventId:randomUUID()}),/verdict|event|changed/i);
});

test("a structured clip command cannot substitute its notes for the recorded artist's words", async () => {
  const f = await fixture();
  const text = "Reject Shot 1 clip because the light form disappears.";
  const command = { ...typed(f, text), note: "An invented artistic assessment." };
  const user = await appendDirectorMessage(f.project.id, { role: "user", shotId: f.shot.id,
    shotLabel: f.shot.label, text });
  await executeDirectorProductionCommand({ projectId: f.project.id, requestId: randomUUID(),
    userMessageId: user.id, command });
  const review = (await store.getProjectReadOnly(f.project.id)).shots[0].review;
  assert.equal(review.notes, "the light form disappears.");
  assert.equal(verdicts(f.runId).at(-1).payload.note, "the light form disappears.");
});
