import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

/*
 * THE FULL BODY RE-DRAWS FROM ITSELF (registry 16, 2026-09-06). Measured the
 * evening before on Bandwidth: a Full Body drawn from the headshot invents the
 * wardrobe below the shoulders every time (a dress once, jeans the next, on the
 * same seed), because the headshot ends at the shoulders. Full Body v7 takes the
 * adopted Full Body as Image 1 through the same resolver the turns use, so a
 * re-draw at the canvas inherits wardrobe, pose and the lowest point of the
 * body. That makes the candidate SELF-SOURCED: its Image 1 is the very view the
 * adoption replaces, so after the store moves the slot the resolver would hand
 * back the new bytes. One rule in character-source.ts reads the archived version
 * instead, for the adoption server's post-commit check and the store's replay.
 * Every rule here was broken on purpose and watched fail (list at the bottom).
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "full-body-redraw-"));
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
const source = await import("@/lib/projects/character-source");
const record = await import("@/lib/projects/character-managed-reference-candidate-record");
const contract = await import("@/lib/projects/character-managed-reference-candidate");
const workflow = await import("@/lib/projects/character-managed-reference-workflow-package-contract");
const store = await import("@/lib/projects/character-managed-reference-candidate-store");
const candidateServer = await import("@/lib/projects/character-managed-reference-candidate-server");
const outputServer = await import("@/lib/projects/character-managed-reference-output-candidate-server");
const reviewContract = await import("@/lib/projects/character-managed-reference-review-contract");
const reviewServer = await import("@/lib/projects/character-managed-reference-review");
const adoptionServer = await import("@/lib/projects/character-managed-reference-adoption-server");
const characterStore = await import("@/lib/projects/character-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const db = cockpitDb();
const BODY = R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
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

/** A character with a reviewed Full Body; the headshot stays the selection. */
async function fixture() {
  const characterId = `redraw-actor-${randomUUID()}`;
  const revision = "2026-09-06T00:30:00.000Z";
  const headshotRef = { filename: `${characterId}-headshot.png`, subfolder: `character-library/${characterId}`, type: "output" };
  const headshot = await writeOutput(headshotRef, Buffer.from(`headshot:${characterId}`));
  const selection = {
    ref: headshotRef, artifactId: `sha256:${headshot.sha256}`, artifactSha256: headshot.sha256, byteLength: headshot.byteLength,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-06T00:00:00.000Z",
  };
  const bodyRef = { filename: `${characterId}-body-v4.png`, subfolder: "character-library/full-body-candidates", type: "output" };
  const body = await writeOutput(bodyRef, Buffer.from(`adopted body:${characterId}`));
  const bodyProvenance = {
    version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: randomUUID(), runId: randomUUID(), candidateId: randomUUID(), acceptanceId: randomUUID(),
    outputCandidateSha256: sha256(`body output:${characterId}`), outputReceiptEventId: sha256(`body receipt:${characterId}`),
    artifactSha256: body.sha256, byteLength: body.byteLength, humanReviewEventId: sha256(`body review:${characterId}`),
    adopterId: "producer-fixture", adoptedAt: "2026-09-06T00:10:00.000Z",
  };
  const character = {
    id: characterId, name: "Redraw Fixture", description: "mid 30s woman, olive skin, black hair", image: headshotRef, sourceArtifact: selection,
    views: { headshot: headshotRef, body: bodyRef }, viewProvenance: { body: bodyProvenance }, versions: [], promptId: null,
    createdAt: "2026-09-06T00:00:00.000Z", updatedAt: revision,
  };
  await fs.writeFile(path.join(dataDir, "characters.json"), JSON.stringify({ characters: [character] }, null, 2), "utf8");
  return { character, characterId, revision, headshotRef, selection, bodyRef, body, bodyProvenance };
}

/** Issue, accept, run, settle and review one Full Body v7 candidate from the adopted body, through the live store and the real trigger. */
async function redraw(f) {
  const imageOne = source.characterManagedReferenceImageOne(BODY, f.character);
  if (f.character.views.body) {
    assert.equal(imageOne.selectedFrom.view, "body", "the Full Body v7 binds the adopted Full Body as Image 1, like a turn");
    assert.equal(imageOne.artifactSha256, f.body.sha256);
    assert.deepEqual(source.characterManagedReferenceFirstIssueRequest(BODY, f.character), { seed: "another" }, "a re-draw from the body draws its seed");
  }
  assert.ok(source.characterManagedReferenceSourceReady(BODY, f.character), "the studio's gate opens on it");
  const pkg = qwen.qwenImageEdit2511ManagedReferencePackage(BODY);
  const candidate = record.createCharacterManagedReferenceCandidate(BODY, {
    id: randomUUID(), issuedAt: "2026-09-06T00:31:00.000Z", characterId: f.characterId, characterRevision: f.revision, sourceArtifact: imageOne,
    targetSlot: f.character.views.body
      ? { state: "present", ref: f.bodyRef, artifactId: `sha256:${f.body.sha256}`, artifactSha256: f.body.sha256, byteLength: f.body.byteLength }
      : { state: "empty" },
    subjectDescription: f.character.description, ...(f.character.views.body ? { seed: 777 } : {}),
    packageEvidence: { artifactId: pkg.packageId, revisionId: pkg.packageRevision, rawSourceSha256: pkg.rawSourceSha256, sourceGraphSha256: pkg.sourceGraphSha256, modelManifestSha256: pkg.modelManifestSha256, operationalStatusAtIssue: "sovereign" },
  });
  assert.equal(candidate.sourceArtifact.selectedFrom.view, imageOne.selectedFrom.view);
  store.insertCharacterManagedReferenceCandidate(BODY, candidate);
  const acceptance = record.createCharacterManagedReferenceCandidateAcceptance(BODY, { id: randomUUID(), acceptedAt: "2026-09-06T00:32:00.000Z", candidate, proof: contract.characterManagedReferenceAcceptanceProof(candidate) });
  assert.equal(store.commitCharacterManagedReferenceAcceptance(BODY, acceptance).outcome, "accepted");
  const projection = await candidateServer.projectCharacterManagedReferenceCandidate(BODY, f.characterId);
  assert.equal(projection.state, "accepted", projection.reason ?? "");

  const runId = randomUUID();
  const payload = workflow.createCharacterManagedReferenceWorkflowPackagePayload(BODY, { runId, candidate, acceptance, referenceImageSelector: `zerobandwidth-runs/${runId}/reference-image.png` });
  assert.deepEqual(payload.bindings.filter((b) => b.slotId === "width" || b.slotId === "height").map((b) => b.value), [1216, 1632], "the canvas rides on the re-draw");
  const t = "2026-09-06T00:33:00.000Z";
  db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, shot_id, stage, parent_id, payload_json, result_json, created_at, updated_at, started_at)
    VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', ?, ?, NULL, NULL, NULL, ?, '{}', ?, ?, ?)`).run(runId, BODY.resourceType, f.characterId, JSON.stringify(payload), t, t, t);
  const graph = { "1": { class_type: "ExactQwenFixture", inputs: {} } };
  const graphSha256 = stableJsonSha256(graph);
  initializeGenerationReceipt({ runId, evidenceEpoch: BODY.evidenceEpoch, recordedAt: t, evidence: {
    intent: { state: "present", payload: { contractVersion: 1, characterId: f.characterId, candidateId: candidate.id } },
    "workflow-package": { state: "present", payload: { contractVersion: 1, packageId: pkg.packageId, revisionId: pkg.packageRevision, rawSourceSha256: pkg.rawSourceSha256, sourceGraphSha256: pkg.sourceGraphSha256, resource: payload.resource } },
    "declared-bindings": { state: "present", payload: { contractVersion: 1, slots: [] } },
    "submitted-graph": { state: "present", payload: { contractVersion: 1, graphSha256, graph } },
    "executed-graph": { state: "present", payload: { contractVersion: 1, graphSha256, graph } },
  } });
  db.prepare("UPDATE cockpit_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(t, runId);
  const outputRef = { filename: `${runId}_00001_.png`, subfolder: "character-library/full-body-candidates", type: "output" };
  const output = await writeOutput(outputRef, Buffer.from(`re-drawn body on the canvas:${runId}`));
  const role = workflow.CHARACTER_MANAGED_REFERENCE_OUTPUT_ROLE;
  const outputEvent = appendGenerationReceiptArtifact({ runId, evidenceEpoch: BODY.evidenceEpoch, link: "output-artifact", role, ordinal: 0, mediaKind: "image", state: "present",
    artifact: { sha256: output.sha256, byteLength: output.byteLength, locator: outputRef },
    producer: { state: "present", runId, bindingId: generationReceiptArtifactBindingId({ link: "output-artifact", role, ordinal: 0 }) },
    derivedFrom: { state: "not-applicable", reason: "Re-draw fixture." }, recordedAt: t });
  const settled = await outputServer.settleCharacterManagedReferenceOutputCandidate(BODY, { payload, runId, output: outputRef }, {
    readCheckpoint: () => ({ outputs: [{ role, ordinal: 0, state: "present", identity: { sha256: output.sha256, byteLength: output.byteLength, locator: outputRef }, latestEvent: { eventId: outputEvent.event.eventId, recordedAt: t } }] }),
  });
  assert.equal(settled.outcome, "adopted");
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, updated_at = ?, finished_at = ? WHERE id = ?").run(JSON.stringify({ workflowPackageOutput: { ref: outputRef, sha256: output.sha256 } }), t, t, runId);
  const outputCandidate = store.readCharacterManagedReferenceOutputCandidate(BODY, runId);
  await reviewServer.recordCharacterManagedReferenceHumanReview(BODY, reviewContract.characterManagedReferenceHumanReviewInput(BODY, {
    characterId: f.characterId, candidateId: candidate.id, runId, outputReceiptEventId: outputCandidate.outputReceiptEventId, outputSha256: outputCandidate.artifact.sha256,
    humanAttestation: true, reviewerId: "producer-fixture", answers: Object.fromEntries(BODY.review.questions.map(({ id }) => [id, "yes"])), note: "The same body, on the canvas.",
  }));
  const review = reviewServer.readCharacterManagedReferenceHumanReview(BODY, runId);
  const proof = {
    version: 1, characterId: f.characterId, characterRevision: candidate.characterRevision, candidateId: candidate.id, candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id, acceptanceSha256: acceptance.acceptanceSha256, runId, outputCandidateSha256: outputCandidate.outputCandidateSha256,
    outputReceiptEventId: outputCandidate.outputReceiptEventId, outputSha256: outputCandidate.artifact.sha256, humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256, sourceSnapshotSha256: candidate.sourceSnapshotSha256, targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true, adopterId: "producer-fixture",
  };
  return { candidate, acceptance, runId, outputRef, output, proof };
}

test("the Full Body v7 is the canvas body that re-draws from the adopted Full Body: same rule as the turns, the body admitted by the ledger's trigger as its own source", () => {
  assert.equal(R.CHARACTER_MANAGED_REFERENCE_RECIPE_REGISTRY_VERSION, 16);
  assert.equal(BODY.recipe.version, "7");
  assert.deepEqual(BODY.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.deepEqual(BODY.sourceRule, R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.sourceRule, "the turns' rule, byte for byte");
  assert.deepEqual(R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6.sourceRule.allowedManagedViews, ["headshot", "front"], "v6 bootstrapped from the identity only");
  assert.ok(R.characterManagedReferenceRecipeIsCatalogued(R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6));
  assert.deepEqual(BODY.canvas, { width: 1216, height: 1632 });
  assert.match(BODY.exactPrompt, /the whole of the subject inside the frame with nothing cut off at any edge/);
  assert.match(BODY.exactPrompt, /If Image 1 already shows the whole subject, keep its pose, proportions, and every visible part exactly as they are, and change nothing but the rendering/);
  assert.doesNotMatch(BODY.exactPrompt, /\bfeet\b|wardrobe|\bperson\b/i, "a subject, never a human");
  assert.equal(sha256(BODY.exactPrompt), BODY.exactPromptSha256);
  assert.deepEqual(BODY.review.questions, R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6.review.questions, "the questions are v6's");
});

test("a re-draw from the adopted Full Body adopts: the new body takes the slot, the old one is archived, and the replay reads the archive as Image 1", async () => {
  const f = await fixture();
  const r = await redraw(f);
  const adopted = await adoptionServer.adoptReviewedCharacterManagedReference(BODY, r.proof);
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.body, r.outputRef, "the re-drawn body is the Full Body now");
  assert.equal(adopted.character.viewProvenance.body.candidateId, r.candidate.id);
  assert.deepEqual(adopted.character.sourceArtifact, f.selection, "the selection did not move");
  const archived = adopted.character.versions.filter((v) => v.view === "body");
  assert.equal(archived.length, 1, "the replaced body is archived once");
  assert.deepEqual(archived[0].ref, f.bodyRef);
  assert.equal(archived[0].artifactSha256, f.body.sha256);
  assert.equal(archived[0].provenance?.adoptionId, f.bodyProvenance.adoptionId, "with the provenance it was adopted under");
  assert.equal(source.characterManagedReferenceImageOneAfterAdoption(BODY, adopted.character, r.candidate.sourceArtifact).artifactSha256, f.body.sha256, "after the commit, Image 1 is the archived version");
  assert.equal(source.characterManagedReferenceImageOne(BODY, adopted.character).artifactSha256, r.output.sha256, "the resolver now answers with the new body, which is why the archive is the rule");

  const replay = await adoptionServer.adoptReviewedCharacterManagedReference(BODY, r.proof);
  assert.equal(replay.outcome, "already-adopted", "the store's replay reads the archived Image 1 too");
  assert.equal((await characterStore.getCharacter(f.characterId)).versions.length, 1, "no second archive");
  assert.equal(db.prepare("SELECT count(*) AS n FROM character_reference_reviewed_adoptions WHERE run_id = ?").get(r.runId).n, 1);

  // A candidate that did NOT bind the replaced view reads the record as it stood
  // before this adoption: without the body this adoption wrote, so the selection.
  assert.equal(source.characterManagedReferenceImageOneAfterAdoption(BODY, adopted.character, f.selection).artifactSha256, f.selection.artifactSha256, "a headshot-sourced candidate's Image 1 is the selection, never the body this adoption made");
  // A self-sourced artifact the archive does not hold is nothing.
  assert.equal(source.characterManagedReferenceImageOneAfterAdoption(BODY, { ...adopted.character, versions: [] }, r.candidate.sourceArtifact), null);
  assert.equal(source.characterManagedReferenceImageOneAfterAdoption(BODY, { ...adopted.character, versions: [{ ...archived[0], artifactSha256: "e".repeat(64) }] }, r.candidate.sourceArtifact), null, "the same ref with other bytes is not it");
});

test("the FIRST Full Body of a character, drawn from the headshot, adopts and replays: the rule never reads the body the adoption itself wrote (found in review)", async () => {
  const f = await fixture();
  // No body yet: the studio's ordinary bootstrap.
  const bare = { ...f.character, views: { headshot: f.headshotRef }, viewProvenance: {} };
  await fs.writeFile(path.join(dataDir, "characters.json"), JSON.stringify({ characters: [bare] }, null, 2), "utf8");
  const imageOne = source.characterManagedReferenceImageOne(BODY, bare);
  assert.equal(imageOne.selectedFrom.view, "headshot", "with no reviewed body the Full Body bootstraps from the selection");
  assert.equal(source.characterManagedReferenceFirstIssueRequest(BODY, bare), undefined, "and keeps the Recipe's seed");
  const r = await redraw({ ...f, character: bare });
  const adopted = await adoptionServer.adoptReviewedCharacterManagedReference(BODY, r.proof);
  assert.equal(adopted.outcome, "adopted", "the first body adopts (its JSON commit and its ledger row together)");
  assert.deepEqual(adopted.character.views.body, r.outputRef);
  assert.equal(adopted.character.versions.length, 0, "nothing to archive on an empty slot");
  assert.equal(db.prepare("SELECT count(*) AS n FROM character_reference_reviewed_adoptions WHERE run_id = ?").get(r.runId).n, 1, "the ledger row committed with the JSON");
  assert.equal((await adoptionServer.adoptReviewedCharacterManagedReference(BODY, r.proof)).outcome, "already-adopted", "and the replay reads the selection, not the body it wrote");
});

/*
 * BREAKS WATCHED FAIL (2026-09-06), each restored after:
 *  - the shared rule reading the resolver on the post-adoption record for a
 *    headshot-sourced candidate → the bootstrap test: the first adoption
 *    throws "attempted to move Source Artifact authority" after the JSON
 *    moved (the review's finding, reproduced)
 *  - the trigger's turn clause without 'body' for the body target → the insert
 *    aborts "malformed Character Full Body candidate evidence"
 *  - the adoption server reading the resolver instead of the shared rule → the
 *    first adoption throws "attempted to move Source Artifact authority"
 *  - the store's replay reading the resolver → the replay throws "no longer has
 *    its exact ... Source authority"
 *  - the shared rule ignoring the archive's bytes → the "other bytes" assertion
 */
