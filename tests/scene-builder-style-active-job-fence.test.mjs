import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * CHOOSING A SCENE BUILDER STYLE OR ANCHOR WAITS FOR THE PROJECT'S ADMITTED WORK (completion matrix P0 #12).
 *
 * A different style concept clears the session's adopted Style Proof, Shot planning and Shot plan; a different
 * anchor clears the selected style too. A queued Shot plan reads the selection, and a Style Proof draws from the
 * anchor, so both routes take the project's own fence (`withProjectTimelineMutationMaintenance`): refused while
 * this project has an active job, unaffected by another project's. Driven through the real routes, store and
 * fence in the sandbox `tests/setup.mjs` gives this file.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const store = await import("@/lib/projects/store");
const styleRoute = await import("@/app/api/projects/[projectId]/scene-builder/studio/[sessionId]/style/route");
const anchorRoute = await import("@/app/api/projects/[projectId]/scene-builder/studio/[sessionId]/style-anchor/route");
const { cockpitDb } = await import("@/lib/server/sqlite");

const SHA = { sources: "a".repeat(64), concepts: "c".repeat(64), first: "d".repeat(64), second: "e".repeat(64) };
const SOURCE = { one: "1".repeat(64), two: "2".repeat(64) };
const source = (sha) => ({ role: "planning-board", artifactId: sha, sha256: sha, byteLength: 10, mediaType: "image/png", originalName: "board.png", width: 100, height: 100 });

/** A session with a chosen style, a chosen anchor, an adopted proof and a Shot plan: what a selection would clear. */
async function projectWithPlannedSession() {
  const project = await store.createProject({ name: `Scene style fence ${randomUUID().slice(0, 8)}` });
  const selectedAt = "2026-11-23T00:00:00.000Z";
  await store.commitSceneBuilderStudioSession(project.id, {
    version: 1, id: "session-1", scope: { kind: "project" },
    sources: [source(SOURCE.one), source(SOURCE.two)], sourceSetSha256: SHA.sources,
    styleConcepts: [{ id: "first", sha256: SHA.first }, { id: "second", sha256: SHA.second }], conceptSetSha256: SHA.concepts,
    scenes: [], warnings: [], createdAt: selectedAt, updatedAt: selectedAt,
    styleAnchor: { sourceArtifactId: SOURCE.one, sourceSha256: SOURCE.one, selectedAt },
    selectedStyle: { conceptId: "first", conceptSha256: SHA.first, selectedAt },
    adoptedStyleProof: { runId: "proof-run", artifactSha256: "f".repeat(64), adoptedAt: selectedAt },
    shotPlan: { version: 1, id: "plan-1", items: [], warnings: [], createdAt: selectedAt },
  });
  return project;
}
const session = async (projectId) => (await store.getProject(projectId)).sceneBuilderStudio.sessions[0];

function admitShotPlan(projectId) {
  const id = randomUUID(), stamp = new Date().toISOString();
  cockpitDb().prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at)
    VALUES (?, 'scene-builder-shot-plan', 'gpu', 'queued', ?, '{}', '{}', ?, ?)`).run(id, projectId, stamp, stamp);
  return () => cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(id);
}
async function patch(route, projectId, body) {
  const response = await route.PATCH(new Request(`http://sandbox/api/projects/${projectId}/scene-builder/studio/session-1`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId, sessionId: "session-1" }) });
  return { status: response.status, body: await response.json() };
}

test("a style selection is refused while this project has admitted work, and keeps the plan it would clear", async () => {
  const project = await projectWithPlannedSession();
  const before = await session(project.id);
  const body = { conceptId: "second", sourceSetSha256: SHA.sources, conceptSetSha256: SHA.concepts };
  const settle = admitShotPlan(project.id);
  try {
    const refused = await patch(styleRoute, project.id, body);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.error, /Active generation work must settle/);
    assert.deepEqual(await session(project.id), before, "the selection, proof and Shot plan the queued job reads are kept");
  } finally { settle(); }

  const elsewhere = admitShotPlan(`unrelated-${randomUUID()}`);
  try {
    const chosen = await patch(styleRoute, project.id, body);
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
    const after = await session(project.id);
    assert.equal(after.selectedStyle.conceptId, "second");
    assert.equal(after.shotPlan, undefined, "a different style still clears the plan once nothing of this project's is admitted");
  } finally { elsewhere(); }
});

test("a style anchor is refused while this project has admitted work, and keeps what it would clear", async () => {
  const project = await projectWithPlannedSession();
  const before = await session(project.id);
  const body = { sourceArtifactId: SOURCE.two, sourceSetSha256: SHA.sources, conceptSetSha256: SHA.concepts };
  const settle = admitShotPlan(project.id);
  try {
    const refused = await patch(anchorRoute, project.id, body);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.error, /Active generation work must settle/);
    assert.deepEqual(await session(project.id), before);
  } finally { settle(); }

  const elsewhere = admitShotPlan(`unrelated-${randomUUID()}`);
  try {
    const anchored = await patch(anchorRoute, project.id, body);
    assert.equal(anchored.status, 200, JSON.stringify(anchored.body));
    const after = await session(project.id);
    assert.equal(after.styleAnchor.sourceSha256, SOURCE.two);
    assert.equal(after.selectedStyle, undefined);
    assert.equal(after.shotPlan, undefined);
  } finally { elsewhere(); }
});
