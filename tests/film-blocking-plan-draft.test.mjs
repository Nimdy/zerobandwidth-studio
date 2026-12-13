/**
 * A PLAN DRAFT AND A BLOCKED STORY UNIT (2026-11-19, P1). A unit whose shot list was planned from its blocking (version
 * 2) is rewritten as version 2 against the same blocking when a draft leaves its scenes as they were, and that blocking
 * is recorded again, byte for byte, against the new timing, so neither goes out of date. A draft that changes a blocked
 * unit's scenes is refused in the artist's words: where everyone stands was planned for its shots as they are.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { fixture, store, artifacts, pure, preview, writer, accepted as acceptRow } from "./film-projection-writer-fixture.mjs";
import { blockingProposal, shotProposalV2 } from "./film-plan-fixture.mjs";

const route = await import("@/app/api/projects/[projectId]/planning/[stage]/route");
const { registerFilmPlanStages, filmBlockingDecisionInputs, filmShotsStage } = await import("@/lib/projects/planning/stages/film-plan");
const off = registerFilmPlanStages(); after(off);
const { compileFilmBlocking } = await import("@/lib/projects/planning/film-blocking");
const { planningArtifactStaleness } = await import("@/lib/projects/planning/staleness");
const { currentPlanningInputShas } = await import("@/lib/projects/planning/sources-server");

const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const current = (projectId, kind, key = "") => artifacts.currentAcceptedPlanningArtifact(projectId, kind, key);
async function put(projectId, body) {
  const response = await route.PUT(new Request("http://film.test/api", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ projectId, stage: "film-scenes" }) });
  return { status: response.status, body: await response.json() };
}
const units = (f) => f.material.notes.scenes.map((scene) => scene.id);
function baseOf(f) {
  const scenes = current(f.project.id, "film.scenes");
  return { scenes: { artifactId: scenes.id, contentSha: scenes.contentSha }, shots: Object.fromEntries(units(f).map((unit) => { const row = current(f.project.id, "film.shots", unit); return [unit, { artifactId: row.id, contentSha: row.contentSha }]; })) };
}

/** The fixture film with its first unit blocked and planned from the blocking (version 2), both units projected. */
async function blockedFilm() {
  const f = await fixture({ source: true }), [u0] = units(f), cast = [f.character.id];
  let project = await store.getProject(f.project.id);
  const blocking = good(compileFilmBlocking(blockingProposal(f.material, 0, cast), { unit: f.scenePlan.scenes[0], directorScenes: pure.filmDirectorScenes(f.scenePlan), material: f.material }));
  const blockingRow = acceptRow(f.project.id, "film.blocking", u0, blocking, Object.fromEntries(Object.entries(await filmBlockingDecisionInputs(blocking)(project, u0))));
  project = await store.getProject(f.project.id);
  const plan = good(pure.compileFilmShotPlan(shotProposalV2(f.material, 0, cast), f.scenePlan, f.material, blocking));
  const content = good(preview.createFilmShotProposal(plan, f.scenePlan, f.material, { runSeed: 9, names: [f.character.name], wardrobeReferenceSha256ByCharacter: {} }));
  const shotsRow = acceptRow(f.project.id, "film.shots", u0, content, Object.fromEntries(Object.entries(await filmShotsStage.inputs(project, u0))));
  for (const artifact of [shotsRow, f.shots[1]]) await writer.projectFilmSceneShots({ projectId: f.project.id, artifact, confirm: [] });
  return { f, blockingRow, shotsRow };
}

test("a draft that leaves a blocked unit's scenes as they were keeps its list at version 2 and records its blocking again against the new timing", async () => {
  const { f, blockingRow } = await blockedFilm(), [u0, u1] = units(f);
  const [a, b] = current(f.project.id, "film.shots", u1).content.plan.shots.map((shot) => shot.id);
  const accept = await put(f.project.id, { structure: { base: baseOf(f), ops: [{ op: "move-shot", shot: b, scene: `${u1}-scene-1`, index: 0 }] } });
  assert.equal(accept.status, 200, JSON.stringify(accept.body));
  assert.equal(accept.body.projection.status, "done", JSON.stringify(accept.body.projection));
  const scenes = current(f.project.id, "film.scenes"), blocking = current(f.project.id, "film.blocking", u0), list = current(f.project.id, "film.shots", u0);
  assert.deepEqual([blocking.version, blocking.origin, blocking.contentSha, blocking.inputs["film.scenes:"]], [2, "artist-edit", blockingRow.contentSha, scenes.contentSha]);
  assert.equal(blocking.metrics.structureEdit.base.id, blockingRow.id);
  const now = await currentPlanningInputShas(await store.getProject(f.project.id));
  assert.equal(planningArtifactStaleness(blocking, now).stale, false, "the blocking goes with the new timing");
  assert.deepEqual([list.content.plan.version, list.content.plan.blockingSha256, list.inputs[`film.blocking:${u0}`]], [2, blockingRow.contentSha, blockingRow.contentSha]);
  assert.equal(planningArtifactStaleness(list, now).stale, false);
  assert.deepEqual(current(f.project.id, "film.shots", u1).content.plan.shots.map((shot) => shot.id), [b, a]);
  assert.equal(Object.keys(current(f.project.id, "film.shots", u1).inputs).some((ref) => ref.startsWith("film.blocking:")), false, "a version-1 list records no blocking");
});

test("a draft that changes a blocked unit's scenes is refused in the artist's words, and nothing is written", async () => {
  const { f, blockingRow, shotsRow } = await blockedFilm();
  const first = shotsRow.content.plan.shots[0].id, count = artifacts.listPlanningArtifactsOfKind(f.project.id, "film.blocking").length;
  const review = await put(f.project.id, { structure: { base: baseOf(f), ops: [{ op: "merge-next", shot: first }] }, previewOnly: true });
  assert.equal(review.status, 200, JSON.stringify(review.body));
  assert.ok(review.body.review.refusals.some((row) => /blocked shot by shot/.test(row)), JSON.stringify(review.body.review.refusals));
  const refused = await put(f.project.id, { structure: { base: baseOf(f), ops: [{ op: "merge-next", shot: first }] } });
  assert.equal(refused.status, 409);
  assert.equal(current(f.project.id, "film.blocking", f.material.notes.scenes[0].id).id, blockingRow.id);
  assert.equal(artifacts.listPlanningArtifactsOfKind(f.project.id, "film.blocking").length, count);
});
