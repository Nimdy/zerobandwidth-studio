/**
 * ASKING FOR LOOKS ALSO DRAWS THEIR PICTURES (owner, 2026-12-04). One press writes three looks and authorizes at most twelve
 * new images, the first four key frames of A, B and C, drawn when the looks are ready. The real Director command, planning
 * owner, proof ledger and concept preparation run on isolated stores; the planner's answer and the GPU admission are fakes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { planningRoute } from "./semantic-planning-fixture.mjs";

const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { planningSha, planningJsonValue } = await import("@/lib/projects/planning/staleness");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { acceptPlanningStageArtifact } = await import("@/lib/projects/planning/planning-route-server");
const { executeDirectorPlanningCommand } = await import("@/lib/director/project-conversation-server");
const proofs = await import("@/lib/director/proof-authorization-server");
const { storyboardConceptSourceSnapshot, storyboardConceptSourceSha256 } = await import("@/lib/projects/storyboard-concept-contract");
const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");

async function film(context, phase) {
  const f = await planningRoute(context, { phase });
  const runs = new Map(), admitted = [], killed = [];
  const gpu = {
    wake: async () => undefined, kill: async (id) => { killed.push(id); if (runs.has(id)) runs.get(id).status = "stopped"; else jobs.cancelPlanningJob(id); }, job: (id) => runs.get(id) ?? null, latest: () => null,
    active: (id) => [...runs.values()].find((row) => row.resourceId === id && row.status === "queued") ?? null,
    admit: async (projectId, conceptId, permitted) => {
      assert.equal(permitted(), true);
      const concept = (await store.getStoryboardBoard(projectId)).concepts.find((row) => row.id === conceptId), snapshot = storyboardConceptSourceSnapshot(projectId, concept);
      const run = { id: `run-${admitted.length + 1}-${randomUUID()}`, kind: "workflow-package", resourceType: "storyboard-concept", resourceId: conceptId, status: "queued", createdAt: new Date().toISOString(), result: {},
        lastError: null, payload: { resource: { id: conceptId, sourceSnapshot: snapshot, sourceSha256: storyboardConceptSourceSha256(snapshot) } } };
      runs.set(run.id, run); admitted.push(concept);
      return run.id;
    },
  };
  /* A finished picture, as the concept's own adoption records it. */
  const board = async (projectId) => { const value = structuredClone(await store.getStoryboardBoard(projectId));
    for (const run of runs.values()) if (run.status === "succeeded") value.concepts.find((row) => row.id === run.resourceId).art = { runId: run.id, sourceSha256: run.payload.resource.sourceSha256, ref: { filename: "p.png", subfolder: "", type: "output" }, width: 1, height: 1, settledAt: run.createdAt };
    return value; };
  const queue = async (projectId, stage, body) => ({ status: 202, body: { planningJobId: jobs.createPlanningJob({ projectId, stage, key: body.key, inputsSha: "1".repeat(64), passVersion: "film-look@test", fresh: true }).id } });
  const overrides = { correct: queue, look: { queue, previews: (input) => proofs.authorizeFilmLookPreviews(input, gpu) } };
  const press = async (command, text = "Show me three new looks.") => {
    const turn = await appendDirectorMessage(f.id, { role: "user", shotId: null, shotLabel: null, text });
    return executeDirectorPlanningCommand(f.id, await f.snapshot(), command, overrides, { requestId: randomUUID(), userMessageId: turn.id });
  };
  /** The planner finishes: three looks, five key frames each. */
  const looksArrive = async (jobId, source) => {
    const raw = structuredClone(source.content);
    raw.chosen = null;
    for (const pitch of raw.pitches) pitch.keyFrames = ["opens", "closes", "passes", "leaves", "reaches"].map((verb) => ({ ...pitch.keyFrames[0], title: `She ${verb}`, words: `A woman ${verb} the steel door.` }));
    const draft = artifacts.createPlanningDraft({ projectId: f.id, kind: "film.look", key: "", schemaVersion: 1, passVersion: "film-look@test", origin: "brain",
      inputs: await filmLookStageDefinition.inputs(await store.getProject(f.id), ""), content: raw });
    cockpitDb().prepare("UPDATE planning_jobs SET status = 'running' WHERE id = ?").run(jobId);
    cockpitDb().prepare("UPDATE planning_jobs SET status = 'done', artifact_id = ? WHERE id = ?").run(draft.id, jobId);
    return draft;
  };
  const advance = () => proofs.advanceDirectorProofAuthorizations(() => true, { ...gpu, board });
  const draw = async (steps = 120) => { for (let at = 0; at < steps; at += 1) { await advance(); for (const run of runs.values()) if (run.status === "queued") run.status = "succeeded"; } };
  return { ...f, press, looksArrive, advance, draw, admitted, killed, gpu, queue, reading: () => proofs.readDirectorProofAuthorizations(f.id).at(-1) };
}

test("new looks: one press writes three looks and draws the first four key frames of each, and never a fifth", async (context) => {
  const f = await film(context, "pitches"), first = artifacts.listPlanningArtifactVersions(f.id, "film.look", "")[0];
  await acceptPlanningStageArtifact(f.id, "film-look", { artifactId: first.id, choice: "B" });
  const chosen = artifacts.currentAcceptedPlanningArtifact(f.id, "film.look", "");
  const result = await f.press({ kind: "new-looks" });
  assert.equal(result.text, "I'm writing three new looks. I'll draw their pictures when they're ready. Your look stays chosen until you choose another.");
  await f.draw(5);
  assert.equal(f.admitted.length, 0, "nothing is drawn before the looks are written");
  assert.deepEqual([f.reading().status, f.reading().maxNewRuns, f.reading().plannedImages, f.reading().framesPerLook], ["waiting-planner", 12, 12, 4]);
  await f.looksArrive(result.continuation.planningJobId, first);
  await f.draw();
  assert.deepEqual(f.admitted.map((row) => [row.pitchLetter, row.pitchFrameIndex]), ["A", "B", "C"].flatMap((letter) => [0, 1, 2, 3].map((index) => [letter, index])));
  assert.deepEqual([f.reading().status, f.reading().usedRuns, f.reading().completedImages], ["completed", 12, 12]);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.id, "film.look", "").id, chosen.id, "the chosen look stays chosen");
  assert.ok((await f.snapshot()).messages.some((row) => /pictures are ready/.test(row.text)));
});

test("pressed twice it is one pass and one set of pictures", async (context) => {
  const f = await film(context, "notes-accepted");
  const one = await f.press({ kind: "new-looks" }), two = await f.press({ kind: "new-looks" });
  assert.match(one.text, /^I'm writing three new looks\./);
  assert.match(two.text, /^I'm already writing three new looks\./);
  assert.equal(one.operation.planningJobId, two.operation.planningJobId);
  assert.equal(one.previewsAuthorizationId, two.previewsAuthorizationId);
  assert.equal(two.continuation.status, "waiting", "the second press queued nothing");
  assert.equal(proofs.readDirectorProofAuthorizations(f.id).length, 1);
  assert.deepEqual(f.killed, []);
});

test("an older authorization still drawing is ended, never an error", async (context) => {
  const f = await film(context, "pitches"), look = artifacts.listPlanningArtifactVersions(f.id, "film.look", "")[0];
  const turn = await appendDirectorMessage(f.id, { role: "user", shotId: null, shotLabel: null, text: "Authorize A concept proofs, with at most 6 new images." });
  const binding = (await f.snapshot()).state.lookBinding;
  const older = await proofs.executeDirectorProofCommand({ projectId: f.id, requestId: randomUUID(), userMessageId: turn.id, binding, command: { kind: "authorize-proofs", binding, letters: ["A"], maxNewRuns: 6 } }, f.gpu);
  await f.advance(); await f.advance(); await f.advance();
  assert.equal(f.admitted.length, 1, "precondition: it is drawing");
  const result = await f.press({ kind: "new-looks" });
  assert.equal(f.killed.length, 1, "its running picture is stopped");
  assert.equal(proofs.readDirectorProofAuthorizations(f.id).find((row) => row.authorizationId === older.authorizationId).status, "cancelled");
  await f.looksArrive(result.continuation.planningJobId, look);
  await f.draw();
  assert.equal(f.reading().status, "completed");
  assert.equal(f.reading().usedRuns, 12);
});

test("accepting the story notes arranges the first looks' pictures too", async (context) => {
  const f = await film(context, "notes"), { question } = await f.snapshot();
  const result = await f.press({ kind: "accept-notes", binding: question.binding, continueTextPlanning: true }, "Looks right. Show me three looks.");
  assert.equal(result.text, "That's how I'll read your story. I'm writing three looks for it. I'll draw their pictures when they're ready.");
  assert.deepEqual([f.reading().plannerJobId, f.reading().maxNewRuns, f.reading().status], [result.continuation.planningJobId, 12, "waiting-planner"]);
  /* Asked in words for the looks alone, nothing is drawn. */
  const g = await film(context, "notes-accepted"), asked = (await g.snapshot()).question;
  await g.press({ kind: "continue-text-planning", binding: asked.binding }, "Develop three Film directions from these accepted Notes. Do not generate concept proof images.");
  assert.equal(proofs.readDirectorProofAuthorizations(g.id).length, 0);
});

test("choosing a look while its pictures are drawn finishes the pictures that were asked for", async (context) => {
  const f = await film(context, "pitches"), first = artifacts.listPlanningArtifactVersions(f.id, "film.look", "")[0];
  const result = await f.press({ kind: "new-looks" });
  const draft = await f.looksArrive(result.continuation.planningJobId, first);
  await f.draw(5);
  assert.ok(f.admitted.length >= 1 && f.admitted.length < 12, "precondition: part way");
  await acceptPlanningStageArtifact(f.id, "film-look", { artifactId: draft.id, choice: "A" });
  await f.draw();
  assert.deepEqual([f.reading().status, f.admitted.length], ["completed", 12]);
});

test("an authorization recorded before this keeps its identity, and the new limit is part of it", async (context) => {
  const f = await film(context, "pitches");
  const turn = await appendDirectorMessage(f.id, { role: "user", shotId: null, shotLabel: null, text: "Authorize A concept proofs, with at most 2 new images." });
  const binding = (await f.snapshot()).state.lookBinding;
  await proofs.executeDirectorProofCommand({ projectId: f.id, requestId: "older", userMessageId: turn.id, binding, command: { kind: "authorize-proofs", binding, letters: ["A"], maxNewRuns: 2, engine: "z-image-turbo" } }, f.gpu);
  const older = f.reading();
  /* The identity as every release before 2026-12-04 computed it. */
  assert.equal(older.authorizationSha, planningSha(planningJsonValue({ projectId: f.id, requestId: "older", userMessageId: turn.id, binding, letters: ["A"], maxNewRuns: 2, engine: "z-image-turbo" })));
  assert.equal("framesPerLook" in older, false);
  const looks = await f.press({ kind: "new-looks" });
  const row = cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(looks.previewsAuthorizationId), widened = { ...JSON.parse(row.action_json), framesPerLook: 8 };
  cockpitDb().prepare("UPDATE director_ledger SET action_json = ? WHERE id = ?").run(JSON.stringify(widened), looks.previewsAuthorizationId);
  assert.equal(proofs.readDirectorProofAuthorizations(f.id).some((entry) => entry.authorizationId === looks.previewsAuthorizationId), false, "a widened limit is not the one recorded");
});
