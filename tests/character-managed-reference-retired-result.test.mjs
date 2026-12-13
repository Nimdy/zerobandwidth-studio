import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

/*
 * A FINISHED RESULT UNDER A RETIRED VERSION IS STILL THE ARTIST'S RESULT
 * (2026-09-05). Registry 15 bumped every view recipe (a declared canvas) on
 * the morning three good turns sat rendered under registry 14: Zero's Side
 * (v7) and Back (v8) and Bandwidth's Back (v8). Before this, a bump left
 * them on the tile as pictures that "cannot be adopted": every read, the run
 * projection, the review and the adoption parsed the record under the LIVE
 * definition and refused their own evidence. Now the closed catalog turns a
 * candidate's recorded recipe identity back into its own definition, and the
 * lifecycle reads, settles, reviews and adopts under that; only issue, accept
 * and admit stay live-only. Every rule here was broken on purpose and watched
 * fail (see the break list at the bottom).
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "managed-reference-retired-result-"));
const dataDir = path.join(sandbox, "data");
const outputDir = path.join(sandbox, "output");
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
await Promise.all([fs.mkdir(dataDir, { recursive: true }), fs.mkdir(outputDir, { recursive: true })]);

const qwen = await import("@/lib/comfy/qwen-image-edit-2511-official-full");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { appendGenerationReceiptArtifact, generationReceiptArtifactBindingId } = await import("@/lib/receipts/artifacts");
const { initializeGenerationReceipt } = await import("@/lib/receipts/ledger");
const R = await import("@/lib/projects/character-managed-reference-recipe");
const record = await import("@/lib/projects/character-managed-reference-candidate-record");
const contract = await import("@/lib/projects/character-managed-reference-candidate");
const workflow = await import("@/lib/projects/character-managed-reference-workflow-package-contract");
const store = await import("@/lib/projects/character-managed-reference-candidate-store");
const candidateServer = await import("@/lib/projects/character-managed-reference-candidate-server");
const adapters = await import("@/lib/projects/workflow-package-resource-adapter");
const outputServer = await import("@/lib/projects/character-managed-reference-output-candidate-server");
const reviewContract = await import("@/lib/projects/character-managed-reference-review-contract");
const reviewServer = await import("@/lib/projects/character-managed-reference-review");
const outputRoute = await import("@/lib/projects/character-managed-reference-output-route-server");
const adoptionServer = await import("@/lib/projects/character-managed-reference-adoption-server");
const media = await import("@/lib/projects/character-managed-reference-candidate-media-server");
const sideServer = await import("@/lib/projects/character-side-profile-candidate-server");
const admitServer = await import("@/lib/projects/character-managed-reference-workflow-package-server");
const characterStore = await import("@/lib/projects/character-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const db = cockpitDb();
const LIVE = R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
const RETIRED = R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(sandbox, { recursive: true, force: true });
});

async function writeOutput(ref, bytes) {
  const file = path.join(outputDir, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return { sha256: sha256(bytes), byteLength: bytes.byteLength };
}

const allYes = (definition) => Object.fromEntries(definition.review.questions.map(({ id }) => [id, "yes"]));

/**
 * The shape of Zero's Side on the morning of the bump: a candidate issued and
 * accepted under Side v7 (turned from the reviewed Full Body), its Run
 * admitted with a v7 payload. The rows are written the way the store wrote
 * them while v7 was live; the store's own writers refuse a retired version
 * (asserted below), so the fixture inserts through the ledger's validated
 * tables directly.
 */
async function retiredFixture() {
  const characterId = `retired-actor-${randomUUID()}`;
  const revision = "2026-09-05T02:00:00.000Z";
  const frontRef = { filename: `${characterId}-front.png`, subfolder: `character-library/${characterId}`, type: "output" };
  const front = await writeOutput(frontRef, Buffer.from(`front:${characterId}`));
  const selection = {
    ref: frontRef, artifactId: `sha256:${front.sha256}`, artifactSha256: front.sha256, byteLength: front.byteLength,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-05T01:00:00.000Z",
  };
  const bodyRef = { filename: `${characterId}-body.png`, subfolder: "character-library/full-body-candidates", type: "output" };
  const body = await writeOutput(bodyRef, Buffer.from(`reviewed body:${characterId}`));
  const bodyProvenance = {
    version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: randomUUID(), runId: randomUUID(), candidateId: randomUUID(), acceptanceId: randomUUID(),
    outputCandidateSha256: sha256(`body output:${characterId}`), outputReceiptEventId: sha256(`body receipt:${characterId}`),
    artifactSha256: body.sha256, byteLength: body.byteLength, humanReviewEventId: sha256(`body review:${characterId}`),
    adopterId: "producer-fixture", adoptedAt: "2026-09-05T01:30:00.000Z",
  };
  const sourceArtifact = {
    ref: bodyRef, artifactId: `sha256:${body.sha256}`, artifactSha256: body.sha256, byteLength: body.byteLength,
    provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "body" }, selectedAt: bodyProvenance.adoptedAt,
  };
  const character = {
    id: characterId, name: "Retired Fixture", description: "A being of light.", image: frontRef, sourceArtifact: selection,
    views: { front: frontRef, body: bodyRef }, viewProvenance: { body: bodyProvenance }, versions: [], promptId: null,
    createdAt: "2026-09-05T00:00:00.000Z", updatedAt: revision,
  };
  await fs.writeFile(path.join(dataDir, "characters.json"), JSON.stringify({ characters: [character] }, null, 2), "utf8");

  const pkg = qwen.qwenImageEdit2511ManagedReferencePackage(RETIRED);
  const candidate = record.createCharacterManagedReferenceCandidate(RETIRED, {
    id: randomUUID(), issuedAt: "2026-09-05T02:01:00.000Z", characterId, characterRevision: revision, sourceArtifact,
    targetSlot: { state: "empty" }, subjectDescription: character.description, seed: 245924981,
    packageEvidence: {
      artifactId: pkg.packageId, revisionId: pkg.packageRevision, rawSourceSha256: pkg.rawSourceSha256,
      sourceGraphSha256: pkg.sourceGraphSha256, modelManifestSha256: pkg.modelManifestSha256, operationalStatusAtIssue: "sovereign",
    },
  });
  const acceptance = record.createCharacterManagedReferenceCandidateAcceptance(RETIRED, {
    id: randomUUID(), acceptedAt: "2026-09-05T02:02:00.000Z", candidate, proof: contract.characterManagedReferenceAcceptanceProof(candidate),
  });
  db.prepare(
    `INSERT INTO character_reference_candidates (
       schema_version, candidate_id, candidate_sha256, character_id, target_view, character_revision, source_snapshot_sha256,
       target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256, workflow_package_revision, source_graph_sha256,
       model_manifest_sha256, operational_status_at_issue, candidate_json, issued_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    candidate.version, candidate.id, candidate.candidateSha256, candidate.characterId, candidate.targetView, candidate.characterRevision,
    candidate.sourceSnapshotSha256, candidate.targetSlotSnapshotSha256, candidate.intent.exactPromptSha256, candidate.intentSha256,
    candidate.package.revisionId, candidate.package.sourceGraphSha256, candidate.package.modelManifestSha256,
    candidate.package.operationalStatusAtIssue, JSON.stringify(candidate), candidate.issuedAt,
  );
  db.prepare(
    `INSERT INTO character_reference_candidate_acceptances (
       schema_version, acceptance_id, acceptance_sha256, candidate_id, candidate_sha256, character_id, target_view, character_revision,
       source_snapshot_sha256, target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256, acceptance_json, accepted_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    acceptance.version, acceptance.id, acceptance.acceptanceSha256, acceptance.candidateId, acceptance.candidateSha256, acceptance.characterId,
    acceptance.targetView, acceptance.characterRevision, acceptance.sourceSnapshotSha256, acceptance.targetSlotSnapshotSha256,
    acceptance.exactPromptSha256, acceptance.intentSha256, JSON.stringify(acceptance), acceptance.acceptedAt,
  );

  const runId = randomUUID();
  const payload = workflow.createCharacterManagedReferenceWorkflowPackagePayload(RETIRED, {
    runId, candidate, acceptance, referenceImageSelector: `zerobandwidth-runs/${runId}/reference-image.png`,
  });
  const t = "2026-09-05T02:03:00.000Z";
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, shot_id, stage, parent_id,
       payload_json, result_json, created_at, updated_at, started_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', ?, ?, NULL, NULL, NULL, ?, '{}', ?, ?, ?)`,
  ).run(runId, RETIRED.resourceType, characterId, JSON.stringify(payload), t, t, t);
  const graph = { "1": { class_type: "ExactQwenFixture", inputs: {} } };
  const graphSha256 = stableJsonSha256(graph);
  initializeGenerationReceipt({
    runId, evidenceEpoch: RETIRED.evidenceEpoch, recordedAt: t,
    evidence: {
      intent: { state: "present", payload: { contractVersion: 1, characterId, candidateId: candidate.id } },
      "workflow-package": { state: "present", payload: { contractVersion: 1, packageId: pkg.packageId, revisionId: pkg.packageRevision, rawSourceSha256: pkg.rawSourceSha256, sourceGraphSha256: pkg.sourceGraphSha256, resource: payload.resource } },
      "declared-bindings": { state: "present", payload: { contractVersion: 1, slots: [] } },
      "submitted-graph": { state: "present", payload: { contractVersion: 1, graphSha256, graph } },
      "executed-graph": { state: "present", payload: { contractVersion: 1, graphSha256, graph } },
    },
  });
  db.prepare("UPDATE cockpit_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(t, runId);
  const outputRef = { filename: `${runId}.png`, subfolder: "character-library/side-candidates", type: "output" };
  const output = await writeOutput(outputRef, Buffer.from(`side render:${runId}`));
  const role = workflow.CHARACTER_MANAGED_REFERENCE_OUTPUT_ROLE;
  const outputEvent = appendGenerationReceiptArtifact({
    runId, evidenceEpoch: RETIRED.evidenceEpoch, link: "output-artifact", role, ordinal: 0, mediaKind: "image", state: "present",
    artifact: { sha256: output.sha256, byteLength: output.byteLength, locator: outputRef },
    producer: { state: "present", runId, bindingId: generationReceiptArtifactBindingId({ link: "output-artifact", role, ordinal: 0 }) },
    derivedFrom: { state: "not-applicable", reason: "Retired-result fixture." }, recordedAt: t,
  });
  return { character, characterId, candidate, acceptance, runId, payload, outputRef, output, outputEventId: outputEvent.event.eventId, t, bodyRef, selection };
}

/**
 * The worker's side after the bump: the registered Side adapter (built for the
 * LIVE definition) parses, names and claims the v7 payload under v7. Its adopt
 * reaches the Run's receipt under v7 too: the fixture's receipt is the initial
 * chain only, so the checkpoint reader refuses it in ITS words, which is past
 * the contract assertion that refuses a v7 payload under the live definition
 * ("unsupported"). The settlement itself runs with that checkpoint stubbed and
 * the store's real writer, then the ledger records the finished Run.
 */
async function settleThroughTheAdapter(f) {
  const adapter = adapters.CHARACTER_SIDE_PROFILE_WORKFLOW_PACKAGE_RESOURCE_ADAPTER;
  const parsed = adapter.parsePayload(f.payload);
  assert.equal(adapter.sourceName(parsed), f.characterId);
  const run = { id: f.runId, projectId: "__library__", shotId: null, stage: null, resourceType: RETIRED.resourceType, resourceId: f.characterId };
  assert.equal((await adapter.claim({ payload: parsed, run })).outcome, "already-owned", "the claim projects the candidate under v7");
  assert.deepEqual(adapter.telemetry(parsed), { kind: "workflow-package-character-side-profile", subEntityName: f.characterId }, "telemetry reads the payload under its own version too (the attempt row and its VRAM peak)");
  await assert.rejects(
    adapter.adopt({ payload: parsed, run, output: f.outputRef, assertLive: () => {} }),
    /preparation states are incomplete/,
    "adopt reads the Run's receipt under v7 (a live-definition adopt would have refused the payload first)",
  );
  const role = workflow.CHARACTER_MANAGED_REFERENCE_OUTPUT_ROLE;
  const settled = await outputServer.settleCharacterManagedReferenceOutputCandidate(RETIRED, { payload: parsed, runId: f.runId, output: f.outputRef }, {
    readCheckpoint: () => ({
      outputs: [{ role, ordinal: 0, state: "present", identity: { sha256: f.output.sha256, byteLength: f.output.byteLength, locator: f.outputRef }, latestEvent: { eventId: f.outputEventId, recordedAt: f.t } }],
    }),
  });
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, updated_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: f.outputRef, sha256: f.output.sha256 } }), f.t, f.t, f.runId);
  return settled;
}

test("the live registry is 16 and Side v7 is retired, catalogued and of the same single-input shape", () => {
  // 15 the morning of 2026-09-05 (the canvas); 16 on 2026-09-06, when the
  // Full Body alone moved to v7 (a re-draw from its own adopted body) and
  // its v6 joined the catalog the same way Side v7 had. The Side, this
  // file's fixture, is still v8 live over v7 retired.
  assert.equal(R.CHARACTER_MANAGED_REFERENCE_RECIPE_REGISTRY_VERSION, 16);
  assert.equal(LIVE.recipe.version, "8");
  assert.equal(RETIRED.recipe.version, "7");
  assert.equal(R.characterManagedReferenceRecipeForTarget("side"), LIVE);
  assert.ok(R.characterManagedReferenceRecipeIsCatalogued(RETIRED), "a retired version is in the closed catalog");
  assert.ok(!R.characterManagedReferenceRecipeIsCatalogued({ ...RETIRED }), "a copy from outside the catalog is not");
  assert.equal(RETIRED.canvas, undefined);
  assert.deepEqual(LIVE.canvas, { width: 1216, height: 1632 });
  const retiredFullBody = R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(retiredFullBody.recipe.version, "6");
  assert.equal(R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.recipe.version, "7");
  assert.ok(R.characterManagedReferenceRecipeIsCatalogued(retiredFullBody), "registry 16's retiree, the Full Body v6, is in the closed catalog too");
  assert.notEqual(R.characterManagedReferenceRecipeForTarget("body"), retiredFullBody);
  assert.deepEqual(retiredFullBody.canvas, { width: 1216, height: 1632 }, "retired with the canvas registry 15 gave it");
});

test("a retired version cannot be issued or accepted anew: the store's writers keep the live definition", async () => {
  const f = await retiredFixture();
  assert.throws(() => store.insertCharacterManagedReferenceCandidate(RETIRED, f.candidate), /exact closed-registry Recipe/);
  assert.throws(() => store.commitCharacterManagedReferenceAcceptance(RETIRED, f.acceptance), /exact closed-registry Recipe/);
});

test("the ledger names the version a candidate was issued under, and the reads follow it", async () => {
  const f = await retiredFixture();
  assert.equal(store.characterManagedReferenceCandidateDefinition(LIVE, f.candidate.id), RETIRED, "resolved by candidate id from the closed catalog");
  assert.equal(store.characterManagedReferenceCandidateDefinition(LIVE, randomUUID()), null, "an unknown candidate resolves to nothing");
  assert.equal(store.latestCharacterManagedReferenceCandidate(LIVE, f.characterId), null, "no candidate under the live version");
  const retired = store.latestRetiredCharacterManagedReferenceCandidate(LIVE, f.characterId);
  assert.equal(retired.recipeVersion, "7");
  assert.equal(retired.candidate.id, f.candidate.id, "parsed under its own version");
  assert.equal(store.readCharacterManagedReferenceCandidate(RETIRED, f.candidate.id).candidateSha256, f.candidate.candidateSha256);
  assert.equal(store.readCharacterManagedReferenceAcceptance(RETIRED, f.candidate.id).id, f.acceptance.id);
  assert.throws(() => store.readCharacterManagedReferenceCandidate({ ...RETIRED }, f.candidate.id), /closed catalog/, "a read still needs a catalogued definition");
  const source = await media.readCharacterManagedReferenceCandidateMedia(LIVE, f.characterId, f.candidate.id, "source");
  assert.equal(source.sha256, f.candidate.sourceArtifact.artifactSha256, "the candidate's media is served under its own version through the live route");
});

test("a Run admitted under v7 settles under v7 after the bump: the adapter resolves the payload's own version", async () => {
  const f = await retiredFixture();
  assert.equal(f.payload.recipe.version, "7");
  assert.equal(f.payload.evidenceEpoch, RETIRED.evidenceEpoch);
  assert.throws(() => workflow.assertCharacterManagedReferenceWorkflowPackagePayload(LIVE, f.payload), /Recipe, package revision, model bytes, engine, or output identity is unsupported/, "under the live definition the v7 payload is foreign");
  const settled = await settleThroughTheAdapter(f);
  assert.equal(settled.outcome, "adopted");
  const output = store.readCharacterManagedReferenceOutputCandidate(RETIRED, f.runId);
  assert.equal(output.candidateId, f.candidate.id);
  assert.equal(output.artifact.sha256, f.output.sha256);
});

test("the projection under the live Recipe stands on the finished retired result: accepted, its own version, its Run succeeded", async () => {
  const f = await retiredFixture();
  await settleThroughTheAdapter(f);
  const projection = await candidateServer.projectCharacterManagedReferenceCandidate(LIVE, f.characterId);
  assert.equal(projection.state, "accepted", projection.reason ?? "");
  assert.equal(projection.candidate.id, f.candidate.id);
  assert.equal(projection.candidate.recipe.version, "7", "the candidate on the tile is the v7 one, parsed under v7");
  assert.equal(projection.acceptance.id, f.acceptance.id);
  assert.equal(projection.run.status, "succeeded");
  assert.equal(projection.run.id, f.runId);
  assert.equal(projection.retired.recipeVersion, "7");
  assert.equal(projection.retired.outputSha256, f.output.sha256);
  assert.match(projection.retired.reason, /It is the candidate on the table: review and adopt it under its own version/);
  await assert.rejects(
    admitServer.admitCharacterManagedReferenceWorkflowPackage(LIVE, { characterId: f.characterId, candidateId: f.candidate.id, authorization: {
      candidateId: f.candidate.id, candidateSha256: f.candidate.candidateSha256, acceptanceId: f.acceptance.id, acceptanceSha256: f.acceptance.acceptanceSha256,
      exactPromptSha256: f.candidate.intent.exactPromptSha256, intentSha256: f.candidate.intentSha256, sourceSnapshotSha256: f.candidate.sourceSnapshotSha256,
      targetSlotSnapshotSha256: f.candidate.targetSlotSnapshotSha256, characterRevision: f.candidate.characterRevision,
    } }),
    (error) => error.status === 409 && /issued under character-side-profile@7, retired since; a finished result is reviewed and adopted under its own version, and a new Run needs a candidate under the live Recipe \(version 8; Discard draws one\)/.test(error.message),
    "a promoted candidate is never RUN again under the live Recipe, and the refusal says so before any payload is parsed",
  );
  // The Side route serves through its compatibility server, which used to carry
  // its own live-bound copy of the run projection: Zero's promoted v7 Side showed
  // "run: null, unsupported" on the restarted server while the generic route
  // showed its Run. One rule now; the wrapper must say what the generic says.
  const viaSideRoute = await sideServer.projectCharacterSideProfileCandidate(f.characterId);
  assert.equal(viaSideRoute.state, "accepted");
  assert.equal(viaSideRoute.candidate.recipe.version, "7");
  assert.equal(viaSideRoute.runProjectionError, null, "the wrapper reads the Run under the candidate's own version");
  assert.equal(viaSideRoute.run?.status, "succeeded");
  assert.equal(viaSideRoute.run?.id, projection.run.id, "the same Run the generic projection reads");
  const runOutput = outputRoute.projectCharacterManagedReferenceRunOutput(LIVE, f.characterId, f.candidate.id, f.runId);
  assert.equal(runOutput.output.contentSha256, f.output.sha256, "the Run output projects under its own version through the live route");
  assert.equal(runOutput.status, "awaiting-human-review");
  assert.equal(runOutput.humanReviewProtocol.version, RETIRED.review.version);
  const bytes = await outputRoute.readCharacterManagedReferenceRunOutputMedia(LIVE, f.characterId, f.candidate.id, f.runId, f.output.sha256);
  assert.equal(bytes.sha256, f.output.sha256, "and its bytes are served");
});

test("a retired candidate whose Run failed, or left no render, stays in the retired block with the reason, never on the table", async () => {
  const failed = await retiredFixture();
  db.prepare("UPDATE cockpit_jobs SET status = 'failed', last_error = 'execution error', updated_at = ?, finished_at = ? WHERE id = ?").run(failed.t, failed.t, failed.runId);
  let projection = await candidateServer.projectCharacterManagedReferenceCandidate(LIVE, failed.characterId);
  assert.equal(projection.candidate, null, "a failed Run is not a finished result");
  assert.equal(projection.state, "ready");
  assert.equal(projection.retired.candidateId, failed.candidate.id);
  assert.equal(projection.retired.run.status, "failed");
  assert.match(projection.retired.reason, new RegExp(`It cannot come onto the table \\(its Run ${failed.runId.slice(0, 8)} is failed\\); Discard draws a new candidate under the live one`));

  const bare = await retiredFixture();
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = '{}', updated_at = ?, finished_at = ? WHERE id = ?").run(bare.t, bare.t, bare.runId);
  projection = await candidateServer.projectCharacterManagedReferenceCandidate(LIVE, bare.characterId);
  assert.equal(projection.candidate, null, "a succeeded Run with no render is not a finished result");
  assert.equal(projection.retired.run.status, "succeeded");
  assert.equal(projection.retired.outputSha256, null);
  assert.match(projection.retired.reason, /It cannot come onto the table \(its Run left no render\)/);
});

test("the OUTPUT ROUTE HANDLERS built for the live Recipe project, review and serve the retired result (Zero's Side dialog showed 'Run receipt or Human Review evidence is invalid')", async () => {
  const f = await retiredFixture();
  await settleThroughTheAdapter(f);
  // The route tree builds its handlers ONCE for the live definition; every read
  // inside must still run under the candidate's own version.
  const handlers = outputRoute.createCharacterManagedReferenceOutputRouteHandlers(LIVE);
  const ctx = (extra = {}) => ({ params: Promise.resolve({ id: f.characterId, targetView: "side", candidateId: f.candidate.id, runId: f.runId, ...extra }) });
  const projected = await handlers.PROJECT(new Request("http://localhost/x"), ctx());
  assert.equal(projected.status, 200, await projected.clone().text());
  const body = await projected.json();
  assert.equal(body.status, "awaiting-human-review");
  assert.equal(body.output.contentSha256, f.output.sha256);
  const served = await handlers.OUTPUT(new Request("http://localhost/x"), ctx({ contentSha: f.output.sha256 }));
  assert.equal(served.status, 200, await served.clone().text());
  assert.equal(served.headers.get("X-Content-SHA256"), f.output.sha256);
  const output = store.readCharacterManagedReferenceOutputCandidate(RETIRED, f.runId);
  const reviewed = await handlers.REVIEW(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    characterId: f.characterId, candidateId: f.candidate.id, runId: f.runId, outputReceiptEventId: output.outputReceiptEventId, outputSha256: output.artifact.sha256,
    humanAttestation: true, reviewerId: "producer-fixture", answers: allYes(LIVE), verdict: "pass", note: null,
  }) }), ctx());
  assert.equal(reviewed.status, 201, await reviewed.clone().text());
  assert.equal(reviewServer.readCharacterManagedReferenceHumanReview(RETIRED, f.runId).verdict, "pass", "the verdict landed under the candidate's own version");
});

test("review and adoption through the live route land on the retired result under its own version; nothing else moves", async () => {
  const f = await retiredFixture();
  await settleThroughTheAdapter(f);
  const output = store.readCharacterManagedReferenceOutputCandidate(RETIRED, f.runId);
  const draft = {
    characterId: f.characterId, candidateId: f.candidate.id, runId: f.runId, outputReceiptEventId: output.outputReceiptEventId,
    outputSha256: output.artifact.sha256, humanAttestation: true, reviewerId: "producer-fixture", answers: allYes(LIVE), note: "The turn is right.",
  };
  await reviewServer.recordCharacterManagedReferenceHumanReview(LIVE, reviewContract.characterManagedReferenceHumanReviewInput(LIVE, draft));
  const review = reviewServer.readCharacterManagedReferenceHumanReview(RETIRED, f.runId);
  assert.equal(review.verdict, "pass");
  assert.equal(review.version, RETIRED.review.version);
  assert.equal(outputRoute.projectCharacterManagedReferenceRunOutput(LIVE, f.characterId, f.candidate.id, f.runId).review.eventId, review.eventId);
  const receiptEpoch = db.prepare("SELECT DISTINCT evidence_epoch FROM generation_receipt_events WHERE run_id = ?").all(f.runId).map((r) => r.evidence_epoch);
  assert.deepEqual(receiptEpoch, [RETIRED.evidenceEpoch], "the verdict is written into the Run's own epoch, never the live one");

  const proof = {
    version: 1, characterId: f.characterId, characterRevision: f.candidate.characterRevision, candidateId: f.candidate.id,
    candidateSha256: f.candidate.candidateSha256, acceptanceId: f.acceptance.id, acceptanceSha256: f.acceptance.acceptanceSha256, runId: f.runId,
    outputCandidateSha256: output.outputCandidateSha256, outputReceiptEventId: output.outputReceiptEventId, outputSha256: output.artifact.sha256,
    humanReviewEventId: review.eventId, humanReviewPayloadSha256: review.payloadSha256, sourceSnapshotSha256: f.candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: f.candidate.targetSlotSnapshotSha256, humanAdoptionAttestation: true, adopterId: "producer-fixture",
  };
  const adopted = await adoptionServer.adoptReviewedCharacterManagedReference(LIVE, proof);
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.side, f.outputRef, "the Side is on the record");
  assert.equal(adopted.character.viewProvenance.side.candidateId, f.candidate.id);
  assert.equal(adopted.character.viewProvenance.side.runId, f.runId);
  assert.deepEqual(adopted.character.views.body, f.bodyRef, "the body it turned from is still there");
  assert.deepEqual(adopted.character.sourceArtifact, f.selection, "the selection did not move");
  assert.equal((await adoptionServer.adoptReviewedCharacterManagedReference(LIVE, proof)).outcome, "already-adopted");
  const stored = await characterStore.getCharacter(f.characterId);
  assert.deepEqual(stored.views.side, f.outputRef);
  assert.equal(db.prepare("SELECT count(*) AS n FROM character_reference_reviewed_adoptions WHERE run_id = ?").get(f.runId).n, 1);
});

/*
 * BREAKS WATCHED FAIL (2026-09-05), each restored after:
 *  - store.characterManagedReferenceCandidateDefinition returning null → the
 *    resolver test, the settle (adapter falls to live: "unsupported"), the
 *    review and the adoption all fail
 *  - candidate-server promotedRetiredCandidate returning null → the
 *    projection test: state "candidate"/"ready", not accepted
 *  - resource adapter own() returning the live definition → the settle test
 *  - output-candidate record guard back to live-only → the settle test
 *  - adoption-contract guard back to live-only → the adoption test
 *  - store insert guard widened to catalogued → the writers test
 *  - the Side wrapper given back a live-bound projectRun override → the
 *    projection test (runProjectionError "unsupported", run null)
 *  - adapter telemetry bound to the live definition again → the settle test
 *  - promotion's Run/render clauses deleted → the failed/no-render test
 *  - admit's retired-version refusal deleted → the projection test (the
 *    payload parser refuses later with "unsupported", a different message)
 *  - the output route factory pre-binding its dependencies to the live
 *    definition again → the handler test: PROJECT answers 409 "Run receipt
 *    or Human Review evidence is invalid" (Zero's Side dialog, reproduced)
 */
