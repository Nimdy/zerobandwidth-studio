/**
 * THE REMAINING COMMAND FAMILIES' OUTCOME THROUGH THE REAL ROUTE, WITH THEIR OWNERS WRAPPED (S1 boundary, 2026-11-27).
 *
 * Production verdicts, the cut, film intake and create-film, each through the real Director route and its real owner:
 *   - success: the statement names the fact the owner's result reports and rests on the reread record of it;
 *   - the owner's result perturbed (a wrapper changes the verdict it reports): the statement follows the result, finds
 *     no such record, and is not said;
 *   - a write followed by a throw: "could not be confirmed", never "saved nothing";
 *   - a refusal before the owner, and the owner's own refusal that wrote nothing: "saved nothing", the latter from the
 *     records and the family's writes compared before and after.
 * No model, GPU or network is reached (the stub fetch refuses everything).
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
const { PlanningError } = await import("@/lib/projects/planning/artifact-store");
const realProduction = await import("@/lib/director/production-commands");
const realCut = await import("@/lib/director/cut-commands");
const realStory = await import("@/lib/director/story-development-server");
const { DIRECTOR_UNCHANGED_WORDS, DIRECTOR_UNCONFIRMED_WORDS, directorTurnOutcomeLines } = await import("@/lib/director/turn-outcome");

/* What each wrapper does this test. */
const mode = { production: null, cut: null, story: null };
mock.module("@/lib/director/production-commands", { namedExports: { ...realProduction,
  executeDirectorProductionCommand: async (...args) => {
    const result = await realProduction.executeDirectorProductionCommand(...args);
    if (mode.production === "perturb") return { ...result, verdict: { ...result.verdict, verdict: result.verdict.verdict === "approved" ? "rejected" : "approved" } };
    if (mode.production === "throw-after") throw new Error("The disk filled after the verdict was written.");
    return result;
  } } });
mock.module("@/lib/director/cut-commands", { namedExports: { ...realCut,
  executeDirectorCutCommand: async (input, ...rest) => {
    /* A write outside the records sha (the project's library-casting switch), then a refusal: the family's project component sees it. */
    if (mode.cut === "write-throw") { await store.updateProject(input.projectId, { directorCastsLibrary: false }); throw new PlanningError("The cut owner failed after a write.", 409); }
    return realCut.executeDirectorCutCommand(input, ...rest);
  } } });
mock.module("@/lib/director/story-development-server", { namedExports: { ...realStory,
  executeDirectorStoryCommand: async (...args) => {
    const result = await realStory.executeDirectorStoryCommand(...args);
    return mode.story === "wrong-film" ? { ...result, createdProjectId: randomUUID() } : result;
  } } });
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const claims = outcome => outcome?.statements.map(row => [row.claim, row.text]);
function offline(context) {
  context.mock.method(globalThis, "fetch", async url => {
    /* An idle ComfyUI queue, so a project write's maintenance check can pass; nothing else answers. */
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    if (String(url).startsWith("http://127.0.0.1:8188/")) return new Response("unavailable", { status: 503 });
    throw new TypeError("fetch failed");
  });
}

/* Disposable receipt-bound clip bytes (the clip-verdict test's fixture): no artist's footage, model or worker. */
async function clipFixture() {
  const project = await store.createProject({ name: `Outcome verdict ${randomUUID()}` });
  const shot = await store.addShot(project.id, { label: "Synthetic moving light" });
  const output = ref(`${randomUUID()}.mp4`, "synthetic-outcome-verdict");
  const bytes = Buffer.from(`Synthetic clip for the outcome test ${randomUUID()}; not rendered footage.`);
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
  return { project, shot, runId: run.id, artifactSha256, command, context: { params: Promise.resolve({ projectId: project.id }) } };
}
const verdictEvents = runId => readGenerationReceipt(runId).history.filter(event => event.link === "human-verdict" && event.state === "present");

test("production: a KEEP decision is stated from the receipt's verdict on the exact bytes, and the Recorded line does not repeat the confirmation", async context => {
  offline(context);
  const f = await clipFixture();
  const response = await POST(post({ text: "Keep Shot 1 clip.", shotId: f.shot.id, requestId: `keep-${randomUUID()}`, command: f.command("approved") }), f.context);
  const body = await response.json();
  assert.equal(response.status, 200, body.error);
  assert.match(body.assistantMessage.text, /^Your KEEP decision on Shot 1's clip is recorded\./, "precondition: the owner's confirmation");
  const outcome = body.assistantMessage.conversation.outcome;
  assert.deepEqual(claims(outcome), [["accepted", "Your KEEP decision on Shot 1's clip is recorded."]]);
  assert.equal(outcome.changed, true);
  const [event] = verdictEvents(f.runId);
  assert.equal(outcome.evidence[0].source.ref, event.eventId, "the statement rests on the receipt's own verdict event");
  assert.equal(outcome.evidence[0].source.sha256, f.artifactSha256);
  assert.deepEqual(directorTurnOutcomeLines(outcome, null, body.assistantMessage.text), { recorded: "Recorded · confirmed in the records", unread: null });
});

test("production: the statement follows the owner's result: a result reporting another verdict than the receipt holds is not said", async context => {
  offline(context);
  const f = await clipFixture();
  mode.production = "perturb";
  try {
    const body = await (await POST(post({ text: "Keep Shot 1 clip.", shotId: f.shot.id, requestId: `perturb-${randomUUID()}`, command: f.command("approved") }), f.context)).json();
    const outcome = body.assistantMessage.conversation.outcome;
    assert.deepEqual(outcome.statements, []);
    assert.deepEqual(outcome.unsupported.map(row => [row.claim, row.subject.kind, row.subject.id, row.reason]),
      [["accepted", "clip-verdict", `${f.shot.id}:${f.artifactSha256}:rejected`, "no-entity"]]);
    assert.equal(directorTurnOutcomeLines(outcome, null, body.assistantMessage.text).recorded, "Recorded: nothing the records confirm");
    assert.equal(verdictEvents(f.runId)[0].payload.verdict, "approved", "precondition: the receipt holds the real owner's verdict");
  } finally { mode.production = null; }
});

test("production: a verdict written and then a throw is never \"saved nothing\"", async context => {
  offline(context);
  const f = await clipFixture();
  mode.production = "throw-after";
  try {
    const body = await (await POST(post({ text: "Keep Shot 1 clip.", shotId: f.shot.id, requestId: `throw-${randomUUID()}`, command: f.command("approved") }), f.context)).json();
    assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
    assert.equal(verdictEvents(f.runId).length, 1, "precondition: the owner's verdict was written");
  } finally { mode.production = null; }
});

test("production: refused before the owner, and refused by the owner with nothing written: both say they saved nothing", async context => {
  offline(context);
  const f = await clipFixture();
  /* No stable request: the route's own check, before any owner. */
  const before = await (await POST(post({ text: "Keep Shot 1 clip.", shotId: f.shot.id, command: f.command("approved") }), f.context)).json();
  assert.deepEqual(claims(before.assistantMessage.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  /* The words say REJECT, the command says KEEP: the owner refuses after reading the turn, before any write. */
  const owned = await (await POST(post({ text: "Reject Shot 1 clip.", shotId: f.shot.id, requestId: `mismatch-${randomUUID()}`, command: f.command("approved") }), f.context)).json();
  assert.match(owned.assistantMessage.text, /explicit recorded artist decision/i, "precondition: the owner's own refusal");
  const outcome = owned.assistantMessage.conversation.outcome;
  assert.deepEqual(claims(outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(outcome.evidence.map(row => row.kind), ["state", "state", "derived"], "decided from the two reads and their comparison");
  assert.equal(verdictEvents(f.runId).length, 0);
});

test("cut: a write outside the records sha, then the owner's refusal, could not be confirmed; the owner's refusal alone saved nothing", async context => {
  offline(context);
  const project = await store.createProject({ name: `Outcome cut ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30, directorCastsLibrary: true });
  const routeContext = { params: Promise.resolve({ projectId: project.id }) };
  /* A real "show the cut" on a project with no takes: the owner refuses and writes nothing. */
  const refused = await (await POST(post({ text: "Show the cut.", shotId: null, requestId: `cut-${randomUUID()}`, command: { kind: "review-cut" } }), routeContext)).json();
  assert.ok(refused.error, "precondition: the cut owner refused");
  assert.deepEqual(claims(refused.assistantMessage.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  mode.cut = "write-throw";
  try {
    const written = await (await POST(post({ text: "Show the cut.", shotId: null, requestId: `cut-write-${randomUUID()}`, command: { kind: "review-cut" } }), routeContext)).json();
    assert.equal((await store.getProjectReadOnly(project.id)).directorCastsLibrary, false, `precondition: the write happened (${written.error})`);
    assert.deepEqual(claims(written.assistantMessage.conversation.outcome), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
  } finally { mode.cut = null; }
});

test("create-film: the new film is stated from its own record; a result naming a film no record holds is not said", async context => {
  offline(context);
  const project = await store.createProject({ name: `Outcome create ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const routeContext = { params: Promise.resolve({ projectId: project.id }) }, name = `Lake Jetty ${randomUUID().slice(0, 8)}`;
  const body = await (await POST(post({ text: `Create a new film project named ${name} lasting 45 seconds.`, shotId: null, requestId: `create-${randomUUID()}`,
    command: { kind: "create-film", name, targetSeconds: 45 } }), routeContext)).json();
  const created = await store.getProjectReadOnly(body.operation.createdProjectId);
  assert.equal(created.targetDurationSeconds, 45);
  assert.match(body.assistantMessage.text, new RegExp(`a separate ${created.targetDurationSeconds}-second film project`), "the confirmation reads the created record");
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["current", `“${name}”, a separate 45-second film, is created.`]]);
  mode.story = "wrong-film";
  try {
    const wrong = await (await POST(post({ text: `Create a new film project named ${name} 2 lasting 45 seconds.`, shotId: null, requestId: `create-wrong-${randomUUID()}`,
      command: { kind: "create-film", name: `${name} 2`, targetSeconds: 45 } }), routeContext)).json();
    const outcome = wrong.assistantMessage.conversation.outcome;
    assert.deepEqual(outcome.statements, []);
    assert.equal(outcome.unsupported[0].reason, "standing", "the named film is missing from the records");
  } finally { mode.story = null; }
});

test("film intake: the saved length and casting are stated from the reread project", async context => {
  offline(context);
  const project = await store.createProject({ name: `Outcome intake ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const body = await (await POST(post({ text: "Make this a 40-second film with exactly two new characters.", shotId: null, requestId: `intake-${randomUUID()}` }),
    { params: Promise.resolve({ projectId: project.id }) })).json();
  assert.match(body.assistantMessage.text, /^Saved this same film at 40 seconds/, body.error);
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["current", "This film is saved at 40 seconds, with existing-library casting off."]]);
});
