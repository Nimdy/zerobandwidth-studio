import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/projects/store";
import * as artifacts from "@/lib/projects/planning/artifact-store";
import { planningSha } from "@/lib/projects/planning/staleness";

async function fixture() {
  const project = await store.createProject({ name: `Exact picture approval ${randomUUID()}` });
  const upstream = artifacts.createArtistPlanningVersion({ projectId: project.id, kind: "film.design", key: "", schemaVersion: 1, passVersion: "test@1", inputs: {}, content: { palette: "amber" } }, "artist");
  const input = { projectId: project.id, kind: "film.shots", key: "scene-1", schemaVersion: 1, passVersion: "test@1", inputs: { "film.design:": upstream.contentSha }, content: { picture: "The bulb is dark." } };
  const base = artifacts.createArtistPlanningVersion(input, "artist");
  const edited = { ...input, content: { picture: "The woman stands beside the dark bulb." } };
  const commit = { expectedBase: { id: base.id, contentSha: base.contentSha, inputsSha: base.inputsSha }, operation: { requestId: randomUUID(), userMessageId: randomUUID(), actor: "agent", previewSha256: planningSha(edited.content) } };
  return { project, upstream, input, base, edited, commit };
}

test("source-bound picture approval appends one locked artist version with actual reviewer provenance; replay never rewinds later work", async () => {
  const { project, base, edited, commit } = await fixture();
  const result = artifacts.createArtistPlanningVersion(edited, "agent", commit);
  assert.equal(result.status, "accepted");
  assert.equal(result.origin, "artist-edit");
  assert.equal(result.locked, true);
  assert.deepEqual(result.metrics.directorPictureEdit, commit);
  assert.deepEqual(artifacts.getPlanningArtifact(base.id).content, { picture: "The bulb is dark." });
  assert.equal(artifacts.getPlanningArtifact(base.id).status, "superseded");
  assert.equal(artifacts.createArtistPlanningVersion(edited, "agent", commit).id, result.id);
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "film.shots", "scene-1").length, 2);
  const later = artifacts.createArtistPlanningVersion({ ...edited, content: { picture: "A later artist decision." } }, "artist");
  assert.equal(artifacts.createArtistPlanningVersion(edited, "agent", commit).id, result.id);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "film.shots", "scene-1").id, later.id);
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "film.shots", "scene-1").length, 3);
});

test("accepted source drift refuses the exact reviewed edit without creating another version", async () => {
  const { project, edited, commit } = await fixture();
  const later = artifacts.createArtistPlanningVersion({ ...edited, content: { picture: "Changed before approval." } }, "artist");
  assert.throws(() => artifacts.createArtistPlanningVersion(edited, "agent", commit), error => error.status === 409 && /source changed/.test(error.message));
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "film.shots", "scene-1").id, later.id);
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "film.shots", "scene-1").length, 2);
});

test("accepted upstream drift refuses a reviewed edit under the same transaction owner", async () => {
  const { project, upstream, base, edited, commit } = await fixture();
  artifacts.createArtistPlanningVersion({ projectId: project.id, kind: upstream.kind, key: upstream.key, schemaVersion: 1, passVersion: "test@1", inputs: {}, content: { palette: "blue" } }, "artist");
  assert.throws(() => artifacts.createArtistPlanningVersion(edited, "agent", commit), error => error.status === 409 && /planning input changed/.test(error.message));
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "film.shots", "scene-1").id, base.id);
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "film.shots", "scene-1").length, 1);
});

test("request replay cannot change content, actor, source or preview provenance", async () => {
  const { project, edited, commit } = await fixture();
  artifacts.createArtistPlanningVersion(edited, "agent", commit);
  const collisions = [
    [{ ...edited, content: { picture: "Different words." } }, commit],
    [edited, { ...commit, operation: { ...commit.operation, actor: "human" } }],
    [edited, { ...commit, expectedBase: { ...commit.expectedBase, id: randomUUID() } }],
    [edited, { ...commit, operation: { ...commit.operation, previewSha256: "0".repeat(64) } }],
  ];
  for (const [input, metadata] of collisions) assert.throws(() => artifacts.createArtistPlanningVersion(input, "agent", metadata), error => error.status === 409 && /another exact artist edit/.test(error.message));
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "film.shots", "scene-1").length, 2);
});

test("conversational metadata cannot bypass actor, Film Shot scope or locked artist-edit authority", async () => {
  const { project, edited, commit } = await fixture();
  for (const [input, actor] of [[edited, "artist"], [{ ...edited, origin: "import" }, "agent"], [{ ...edited, locked: false }, "agent"], [{ ...edited, kind: "film.notes" }, "agent"]]) {
    assert.throws(() => artifacts.createArtistPlanningVersion(input, actor, commit), error => error.status === 400);
  }
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "film.shots", "scene-1").length, 1);
});

test("the existing two-argument manual artist edit retains its accepted locked behavior", async () => {
  const { project, base, edited } = await fixture();
  const result = artifacts.createArtistPlanningVersion(edited, "artist");
  assert.equal(result.status, "accepted");
  assert.equal(result.locked, true);
  assert.equal(result.metrics.directorPictureEdit, undefined);
  assert.equal(artifacts.getPlanningArtifact(base.id).status, "superseded");
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "film.shots", "scene-1").id, result.id);
});
