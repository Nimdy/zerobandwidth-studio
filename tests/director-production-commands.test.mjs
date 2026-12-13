import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/projects/store";
import { appendDirectorMessage, beginDirectorRequest } from "@/lib/projects/director";
import { artistDirection } from "./artist-direction-fixture.mjs";
import { stillDirectionExpected } from "@/lib/projects/artist-still-direction-authority";
import { createProjectKeyframeArtistSourceSnapshot, projectKeyframeArtistSourceSha256 } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import { productionStillAuthorizationSourceSha, readDirectorProductionStillAuthorizations } from "@/lib/director/execution-budget";
import { executeDirectorProductionCommand, parseDirectorProductionCommand, typedDirectorProductionCommand, directorProductionStillRenderRequested,
  parseDirectorProductionStillRenderBinding } from "@/lib/director/production-commands";
import { createRenderStageJob, updateJob } from "@/lib/projects/gpu-job-store";
import { initializeGenerationReceipt } from "@/lib/receipts/ledger";
import { appendGenerationReceiptArtifact } from "@/lib/receipts/artifacts";
import { readGenerationReceipt } from "@/lib/receipts/read";

async function fixture() {
  const project = await store.createProject({ name: `Synthetic Director state ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 10 });
  const shot = await store.addShot(project.id, { label: "Synthetic opening", prompt: "Stone surfaces." });
  const current = await store.getProjectReadOnly(project.id);
  const saved = await store.commitStillDirection(project.id, shot.id, stillDirectionExpected(current, current.shots[0]), artistDirection([], "Angular stone surfaces."));
  assert.equal(saved.outcome, "saved");
  const source = createProjectKeyframeArtistSourceSnapshot(saved.project, saved.project.shots.find(row => row.id === shot.id));
  return { projectId: project.id, shotId: shot.id, source,
    target: { shotId: shot.id, directionRevision: source.direction.revision, sourceSha: productionStillAuthorizationSourceSha(source) } };
}
async function execute(fixture, command, requestId = randomUUID()) {
  const text=command.kind==="record-image-verdict" ? `${command.verdict==="approved" ? "Approve" : "Reject"} the opening image for Shot 1.`
    : command.kind === "render-authorized-still" ? "As the simulated filmmaker, render the authorized opening still for Shot 1." : JSON.stringify(command);
  if (command.kind === "render-authorized-still") {
    const { kind: _kind, ...stillRender } = command;
    beginDirectorRequest(fixture.projectId, requestId, { text, requestId, stillRender });
  }
  const user = await appendDirectorMessage(fixture.projectId, { role: "user", shotId: null, shotLabel: null, text });
  return executeDirectorProductionCommand({ projectId: fixture.projectId, requestId, userMessageId: user.id, command });
}

test("production authorization binds current creative inputs and increments without generating or rewriting a base grant", async () => {
  const f = await fixture(), before = await store.getProjectReadOnly(f.projectId);
  const created = await execute(f, { kind: "authorize-production-stills", targets: [f.target], maxNewRuns: 1 });
  const grant = created.authorization;
  assert.equal(grant.maxNewRuns, 1);
  assert.deepEqual(await store.getProjectReadOnly(f.projectId), before);
  const command = { kind: "extend-generation-budget", budgetKind: "production-stills", authorizationId: grant.authorizationId,
    authorizationSha: grant.authorizationSha, additionalNewRuns: 2 };
  await execute(f, command);
  const read = readDirectorProductionStillAuthorizations(f.projectId)[0];
  assert.equal(read.maxNewRuns, 1); assert.equal(read.effectiveMaxNewRuns, 3); assert.equal(read.usedRuns, 0);
  await store.updateShot(f.projectId, f.shotId, { seed: before.shots[0].seed + 1 });
  await assert.rejects(execute(f, command), /inputs changed/i);
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].effectiveMaxNewRuns, 3);
});

test("artist still verdicts bind the exact v2 receipt Run and image, preserve earlier verdicts and never approve another image", async () => {
  const f = await fixture(), run = createRenderStageJob({ projectId: f.projectId, shotId: f.shotId, stage: "keyframe" });
  const epoch = "synthetic-director-image-review-v1";
  initializeGenerationReceipt({ runId: run.id, evidenceEpoch: epoch });
  const bytes = Buffer.from("synthetic image bytes: never a generated or artist-approved Echo image"), sha256 = createHash("sha256").update(bytes).digest("hex");
  const ref = { filename: `${run.id}.png`, subfolder: "", type: "output" };
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.filename), bytes);
  appendGenerationReceiptArtifact({ runId: run.id, evidenceEpoch: epoch, link: "output-artifact", role: "review-image", ordinal: 0, mediaKind: "image", state: "present",
    producer: { state: "present", runId: run.id, bindingId: "output:review-image:0" }, derivedFrom: { state: "not-applicable", reason: "Synthetic CPU fixture only." },
    artifact: { sha256, byteLength: bytes.length, locator: ref } });
  const fullSourceSha = projectKeyframeArtistSourceSha256(f.source);
  assert.equal((await store.claimProjectKeyframeRenderForSource(f.projectId, f.shotId, run.id, fullSourceSha, "artist-intent")).outcome, "claimed");
  assert.equal((await store.adoptProjectKeyframeRenderForSource(f.projectId, f.shotId, run.id, fullSourceSha, ref, "artist-intent")).outcome, "adopted");
  updateJob(run.id, { status: "completed" });
  const before = await store.getProjectReadOnly(f.projectId);
  const command = { kind: "record-image-verdict", shotId: f.shotId, runId: run.id, output: ref, artifactSha256: sha256, verdict: "approved", note: "Synthetic test verdict only." };
  await assert.rejects(execute(f, { ...command, artifactSha256: "a".repeat(64) }), /image bytes changed/i);
  await assert.rejects(execute(f, { ...command, runId: randomUUID() }), /Run changed/i);
  assert.equal(readGenerationReceipt(run.id).links["human-verdict"].state, "not-run");
  const requestId = randomUUID();
  await execute(f, command, requestId); await execute(f, command, requestId);
  assert.equal(readGenerationReceipt(run.id).history.filter(row => row.link === "human-verdict" && row.state === "present").length, 1);
  assert.equal(readGenerationReceipt(run.id).links["human-verdict"].latestEvent.payload.note,null,"a structured command cannot invent a note absent from the recorded image-review wording");
  await execute(f, { ...command, verdict: "rejected", note: "Later synthetic review, earlier evidence preserved." });
  const receipt = readGenerationReceipt(run.id);
  assert.equal(receipt.evidenceEpoch, epoch);
  assert.equal(receipt.links["human-verdict"].latestEvent.payload.artifactSha256, sha256);
  assert.equal(receipt.links["human-verdict"].latestEvent.payload.verdict, "rejected");
  assert.equal(receipt.history.filter(row => row.link === "human-verdict" && row.state === "present").length, 2);
  assert.deepEqual(await store.getProjectReadOnly(f.projectId), before, "visual verdict must not change media, Shot approval or planning");
  const text="As the simulated filmmaker, approve the opening image for Shot 1.";
  const reading={state:{production:{shots:[{id:f.shotId,index:1,still:ref,stillRunId:run.id}]},retrieval:{shots:[{shotId:f.shotId,still:{sha256}}]}}};
  const agentCommand=typedDirectorProductionCommand(text,reading);
  assert.ok(agentCommand,"the same ordinary image review supports explicit simulated provenance");
  const user=await appendDirectorMessage(f.projectId,{role:"user",shotId:f.shotId,shotLabel:null,text});
  await executeDirectorProductionCommand({projectId:f.projectId,requestId:randomUUID(),userMessageId:user.id,command:agentCommand});
  const agentReview=readGenerationReceipt(run.id);
  assert.equal(agentReview.links["human-verdict"].latestEvent.payload.actor,"agent");
  assert.equal(agentReview.links["human-verdict"].latestEvent.payload.verdict,"approved");
  assert.equal(agentReview.history.filter(row=>row.link==="human-verdict" && row.state==="present").length,3,"earlier owner-attributed synthetic verdicts are preserved");
  assert.deepEqual(await store.getProjectReadOnly(f.projectId),before);
});

test("production command parser rejects loose approvals, invalid hashes, extra engine overrides and unbounded increments", () => {
  assert.equal(parseDirectorProductionCommand({ kind: "accept-planning" }), null);
  assert.throws(() => parseDirectorProductionCommand({ kind: "record-image-verdict", verdict: "approved" }), /exact current source or image/i);
  assert.throws(() => parseDirectorProductionCommand({ kind: "authorize-production-stills", targets: [], maxNewRuns: 1000 }), /bounded/i);
  assert.throws(() => parseDirectorProductionCommand({ kind: "extend-generation-budget", budgetKind: "production-stills", authorizationId: "budget", authorizationSha: "a".repeat(64), additionalNewRuns: 1, engine: "other" }), /unsupported fields/i);
});

test("explicit chat authorizations and increments use exact retrieved identities and cannot silently drop an unknown Shot", () => {
  const target={shotId:"retrieved-shot",sourceSha:"a".repeat(64),directionRevision:"b".repeat(64)};
  const snapshot={state:{retrieval:{shots:[{...target,index:3}],budgets:[{authorizationId:"exact-budget",authorizationSha:"c".repeat(64),scope:"production-stills"}]}}};
  assert.deepEqual(typedDirectorProductionCommand("Authorize at most 1 new opening still for Shot 3",snapshot),{kind:"authorize-production-stills",targets:[target],maxNewRuns:1});
  assert.throws(()=>typedDirectorProductionCommand("Authorize 2 stills for Shots 3 and 9",snapshot),/Shot 9.*verified accepted still source/i);
  assert.deepEqual(typedDirectorProductionCommand("Add 2 additional new images to budget exact-budget",snapshot),{kind:"extend-generation-budget",budgetKind:"production-stills",authorizationId:"exact-budget",authorizationSha:"c".repeat(64),additionalNewRuns:2});
  assert.throws(()=>typedDirectorProductionCommand("Add 2 new images to budget another-budget",snapshot),/exact recorded budget/i);
});

function stillRenderReading() {
  const target = { shotId: "current-shot", sourceSha: "a".repeat(64), directionRevision: "b".repeat(64) };
  const grant = { authorizationId: "current-still-grant", authorizationSha: "c".repeat(64), scope: "production-stills", status: "authorized", remainingNewRuns: 1,
    targets: [`${target.shotId}:${target.sourceSha}:${target.directionRevision}`], runIds: [] };
  return { target, grant, snapshot: { state: { retrieval: { budgetsRead: true, shots: [{ ...target, index: 1, sourceError: null }], budgets: [grant] } } } };
}

test("ordinary simulated-filmmaker authorization and rendering bind one current accepted opening source and its exact recorded grant", () => {
  const { target, grant, snapshot } = stillRenderReading();
  assert.deepEqual(typedDirectorProductionCommand("As the simulated filmmaker, authorize exactly one new opening still for Shot 1.", snapshot),
    { kind: "authorize-production-stills", targets: [target], maxNewRuns: 1 });
  for (const prefix of ["", "As the simulated filmmaker, "]) {
    assert.equal(directorProductionStillRenderRequested(`${prefix}Render the authorized opening still for Shot 1.`), true);
    assert.deepEqual(typedDirectorProductionCommand(`${prefix}Render the authorized opening still for Shot 1.`, snapshot),
      { kind: "render-authorized-still", authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha, ...target });
  }
  snapshot.state.retrieval.budgets.unshift({ ...grant, authorizationId: "spent-unrelated-assets", scope: "assets", status: "exhausted", remainingNewRuns: 0, targets: ["another-asset"] });
  assert.equal(typedDirectorProductionCommand("Render the authorized opening still for Shot 1.", snapshot).authorizationId, grant.authorizationId,
    "an exhausted unrelated grant does not exhaust this exact still source");
});

test("ordinary still rendering refuses missing, unread, exhausted, ambiguous or drifted authority without guessing another grant", () => {
  const text = "As the simulated filmmaker, render the authorized opening still for Shot 1.";
  const missing = stillRenderReading(); missing.snapshot.state.retrieval.budgets = [];
  const unread = stillRenderReading(); unread.snapshot.state.retrieval.budgetsRead = false;
  const exhausted = stillRenderReading(); exhausted.grant.status = "exhausted"; exhausted.grant.remainingNewRuns = 0;
  const ambiguous = stillRenderReading(); ambiguous.snapshot.state.retrieval.budgets.push({ ...ambiguous.grant, authorizationId: "another-current-grant" });
  const wrongSource = stillRenderReading(); wrongSource.snapshot.state.retrieval.shots[0].sourceSha = "d".repeat(64);
  const wrongRevision = stillRenderReading(); wrongRevision.snapshot.state.retrieval.shots[0].directionRevision = "e".repeat(64);
  const sourceError = stillRenderReading(); sourceError.snapshot.state.retrieval.shots[0].sourceError = "The accepted source could not be read.";
  for (const { snapshot } of [missing, unread, exhausted, ambiguous, wrongSource, wrongRevision, sourceError]) {
    assert.throws(() => typedDirectorProductionCommand(text, snapshot), error => error.status === 409, "ordinary render text cannot become a guessed or broadened authorization");
  }
  const { snapshot } = stillRenderReading();
  for (const wording of ["Should I render the authorized opening still for Shot 1?", "Do not render the authorized opening still for Shot 1.", "Render the authorized opening still for Shot 1 and retry if needed.", "Maybe render the authorized opening still for Shot 1.", "Render all authorized opening stills."]) {
    assert.equal(directorProductionStillRenderRequested(wording), false);
    assert.equal(typedDirectorProductionCommand(wording, snapshot), null, wording);
  }
});

test("still render context carries no consent and the executor refuses missing or changed frozen source bindings", async () => {
  const f = await fixture(), grant = (await execute(f, { kind: "authorize-production-stills", targets: [f.target], maxNewRuns: 1 })).authorization;
  const binding = { authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha, ...f.target };
  assert.deepEqual(parseDirectorProductionStillRenderBinding(binding), binding);
  for (const raw of [{ ...binding, engine: "other" }, { ...binding, sourceSha: "invalid" }, { ...binding, authorizationSha: "invalid" }, { ...binding, directionRevision: null }]) {
    assert.equal(parseDirectorProductionStillRenderBinding(raw), null);
  }
  for (const [text, frozen] of [["Show the opening still for Shot 1.", binding], ["Render the authorized opening still for Shot 1.", undefined],
    ["Render the authorized opening still for Shot 1.", { ...binding, sourceSha: "d".repeat(64) }], ["Render the authorized opening still for Shot 2.", binding]]) {
    const requestId = randomUUID(), user = await appendDirectorMessage(f.projectId, { role: "user", shotId: f.shotId, shotLabel: null, text });
    beginDirectorRequest(f.projectId, requestId, { text, requestId, ...(frozen ? { stillRender: frozen } : {}) });
    await assert.rejects(executeDirectorProductionCommand({ projectId: f.projectId, requestId, userMessageId: user.id, command: { kind: "render-authorized-still", ...binding } }), /recorded natural render request/i);
  }
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].usedRuns, 0);
});

test("the ordinary render command still refuses changed canonical source before admission or budget spending", async () => {
  const f = await fixture(), authorization = (await execute(f, { kind: "authorize-production-stills", targets: [f.target], maxNewRuns: 1 })).authorization;
  const command = typedDirectorProductionCommand("Render the authorized opening still for Shot 1.", { state: { retrieval: { budgetsRead: true,
    shots: [{ ...f.target, index: 1, sourceError: null }], budgets: [{ ...authorization, scope: "production-stills", status: "authorized", remainingNewRuns: 1,
      targets: [`${f.target.shotId}:${f.target.sourceSha}:${f.target.directionRevision}`] }] } } });
  assert.equal(command.kind, "render-authorized-still");
  const before = await store.getProjectReadOnly(f.projectId);
  await store.updateShot(f.projectId, f.shotId, { seed: before.shots[0].seed + 1 });
  await assert.rejects(execute(f, command), /inputs changed/i);
  const reading = readDirectorProductionStillAuthorizations(f.projectId)[0];
  assert.equal(reading.usedRuns, 0); assert.equal(reading.remainingNewRuns, 1); assert.deepEqual(reading.reservations, []);
});
