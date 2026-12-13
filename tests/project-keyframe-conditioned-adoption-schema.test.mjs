import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { cockpitDb } from "@/lib/server/sqlite";
import { createProjectKeyframeConditionedOutputCandidate } from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import { createProjectKeyframeConditionedAdoptionCommand } from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import { createProjectKeyframeConditionedAdoptionRecord, parseStoredProjectKeyframeConditionedAdoptionRecordJson } from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import { insertProjectKeyframeConditionedAdoptionWithinTransaction } from "@/lib/projects/project-keyframe-conditioned-adoption-store";
import { createProjectKeyframeConditionedWorkflowPackageSourceSnapshot } from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { createProjectKeyframeConditionedWorkflowPackagePayload } from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const RUN = "923e4567-e89b-42d3-a456-426614174000";
const OUTPUT = "c".repeat(64);
const OUTPUT_EVENT = "d".repeat(64);
const REVIEW_EVENT = "e".repeat(64);
const REVIEW_SHA = "f".repeat(64);
const TIME = "2026-09-07T19:00:00.000Z";

async function fixture(choice = "body") {
  const shot = mkShot({ id: "body-schema-shot", castMemberIds: ["zero"] });
  Object.assign(shot, { conditionedReferenceView: choice === "ensemble" ? "source" : choice, prompt: "Show the subject from Image 1 among rings." });
  const head = {
    ref: ref("head.png"), artifactId: `sha256:${"a".repeat(64)}`,
    artifactSha256: "a".repeat(64), byteLength: 100,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: TIME,
  };
  const project = mkProject([shot], { id: "body-schema-project", castDescriptors: {
    zero: { name: "Zero", description: "a ribbon being", image: head.ref, sourceArtifact: head,
      viewArtifacts: { body: { ref: ref("body.png"), sha256: "b".repeat(64), byteLength: 200 } } },
  } });
  if (choice === "ensemble") {
    shot.castMemberIds = ["zero", "second"];
    const second = { ...head, ref: ref("second.png"), artifactSha256: "8".repeat(64), artifactId: `sha256:${"8".repeat(64)}` };
    project.castDescriptors.second = { name: "Second", description: "a second being", image: second.ref, sourceArtifact: second };
  }
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot);
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN, source, promptAuthorship: exactPromptAuthorshipEvidence({ projectId: project.id, shotId: shot.id, prompt: shot.prompt }),
  });
  const candidate = createProjectKeyframeConditionedOutputCandidate({
    runId: RUN, projectId: project.id, shotId: shot.id,
    resourceSourceSha256: payload.resource.sourceSha256,
    recipeRevision: `project-keyframe-character-qwen@${payload.recipe.version}`,
    outputReceiptEventId: OUTPUT_EVENT,
    artifact: { sha256: OUTPUT, byteLength: 300, ref: ref("output.png", "keyframe") }, settledAt: TIME,
  });
  const command = await createProjectKeyframeConditionedAdoptionCommand({
    version: 1, projectId: project.id, shotId: shot.id, runId: RUN,
    sourceSha256: payload.resource.sourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_EVENT, outputSha256: OUTPUT, outputByteLength: 300,
    humanReviewEventId: REVIEW_EVENT, humanReviewPayloadSha256: REVIEW_SHA,
    humanAdoptionAttestation: true, adopterId: "test-producer",
  });
  const review = {
    ...command, eventId: REVIEW_EVENT, payloadSha256: REVIEW_SHA,
    verdict: "pass", disposition: "approved",
  };
  const adoption = createProjectKeyframeConditionedAdoptionRecord({ command, candidate, review, adoptedAt: TIME });
  return { payload, adoption, candidate, project, shot };
}

/**
 * Execute the installed production trigger with existing Run/receipt rows.
 * The surrounding receipt lifecycle is covered elsewhere; this isolates the
 * database's reviewed-adoption gate without copying its SQL into the test.
 * tests/setup.mjs places cockpitDb() and BOTH data roots in a disposable sandbox.
 */
function adoptionDatabase(subject, editPayload = (payload) => payload) {
  const installed = cockpitDb();
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE cockpit_jobs (id TEXT PRIMARY KEY, kind TEXT, resource_type TEXT,
      resource_id TEXT, project_id TEXT, shot_id TEXT, stage TEXT, status TEXT, payload_json TEXT);
    CREATE TABLE generation_receipt_events (event_id TEXT PRIMARY KEY, run_id TEXT,
      link TEXT, state TEXT, payload_json TEXT, payload_sha256 TEXT);
  `);
  db.exec(installed.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'project_keyframe_reviewed_adoptions'").get().sql);
  db.function("zb_project_keyframe_adoption_valid", (json) => parseStoredProjectKeyframeConditionedAdoptionRecordJson(json) ? 1 : 0);
  db.exec(installed.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'project_keyframe_reviewed_adoptions_validate_insert'").get().sql);
  const { adoption, project, shot } = subject;
  const command = adoption.command;
  db.prepare("INSERT INTO cockpit_jobs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    RUN, "workflow-package", "project-keyframe", shot.id, project.id, shot.id,
    "keyframe", "succeeded", JSON.stringify(editPayload(structuredClone(subject.payload))),
  );
  const receipt = { contractVersion: 2, role: "generated-image", ordinal: 0,
    mediaKind: "image", sha256: OUTPUT, byteLength: 300, locator: adoption.output.ref };
  const review = {
    contract: "project-keyframe-conditioned-human-review", reviewVersion: 1,
    artifactSha256: OUTPUT, verdict: "pass", disposition: "approved", actor: "human", humanAttestation: true,
    binding: { projectId: project.id, shotId: shot.id, runId: RUN,
      sourceSha256: command.sourceSha256, outputCandidateSha256: command.outputCandidateSha256 },
    outputReceipt: { eventId: OUTPUT_EVENT, sha256: OUTPUT, byteLength: 300 },
    authority: { automatedVerdictAllowed: false, shotMutationWritten: false, adoptionWritten: false },
    claimBoundary: { reviewScope: "output-eligibility-only", adoptionRequired: true },
  };
  const insert = db.prepare("INSERT INTO generation_receipt_events VALUES (?, ?, ?, ?, ?, ?)");
  insert.run(OUTPUT_EVENT, RUN, "output-artifact", "present", JSON.stringify(receipt), "0".repeat(64));
  insert.run(REVIEW_EVENT, RUN, "human-verdict", "present", JSON.stringify(review), REVIEW_SHA);
  return db;
}

test("installed reviewed-adoption gate accepts a passing Full Body recipe 2 Run", async () => {
  const subject = await fixture();
  assert.equal(subject.payload.recipe.version, "2");
  assert.equal(subject.payload.resource.sourceSnapshot.version, 3);
  const db = adoptionDatabase(subject);
  try {
    insertProjectKeyframeConditionedAdoptionWithinTransaction(db, subject.adoption);
    assert.equal(db.prepare("SELECT count(*) AS n FROM project_keyframe_reviewed_adoptions").get().n, 1);
  } finally { db.close(); }
});

test("installed reviewed-adoption gate still accepts the unchanged legacy recipe", async () => {
  const subject = await fixture("source");
  assert.equal(subject.payload.recipe.version, "1");
  const db = adoptionDatabase(subject);
  try {
    insertProjectKeyframeConditionedAdoptionWithinTransaction(db, subject.adoption);
    assert.equal(db.prepare("SELECT count(*) AS n FROM project_keyframe_reviewed_adoptions").get().n, 1);
  } finally { db.close(); }
});

test("installed adoption gate retains legacy two-character snapshot 2", async () => {
  const subject = await fixture("ensemble");
  assert.equal(subject.payload.recipe.version, "1");
  assert.equal(subject.payload.resource.sourceSnapshot.version, 2);
  const db = adoptionDatabase(subject);
  try {
    insertProjectKeyframeConditionedAdoptionWithinTransaction(db, subject.adoption);
    assert.equal(db.prepare("SELECT count(*) AS n FROM project_keyframe_reviewed_adoptions").get().n, 1);
  } finally { db.close(); }
});

for (const [choice, wrongRecipe] of [["body", "1"], ["source", "2"]]) {
  test(`installed adoption gate refuses ${choice} source relabelled as recipe ${wrongRecipe}`, async () => {
    const subject = await fixture(choice);
    const db = adoptionDatabase(subject, (payload) => {
      payload.recipe.version = wrongRecipe;
      return payload;
    });
    try {
      assert.throws(() => insertProjectKeyframeConditionedAdoptionWithinTransaction(db, subject.adoption),
        /malformed or unapproved/);
      assert.equal(db.prepare("SELECT count(*) AS n FROM project_keyframe_reviewed_adoptions").get().n, 0);
    } finally { db.close(); }
  });
}
