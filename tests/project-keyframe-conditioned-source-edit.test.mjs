import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { register } from "node:module";
import { pickShotEdit } from "@/lib/projects/contracts";
import { validateShotPatch } from "@/lib/projects/validate";
import { addShot, createProject, getProject, updateShot } from "@/lib/projects/store";
// Next resolves this extensionless package path in the app; plain Node needs
// its published .js entry. The route and all its store/maintenance code stay real.
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context);
  }
`)}`, import.meta.url);
const { PATCH } = await import("../app/api/projects/[projectId]/shots/[shotId]/route.ts");

async function frozenCastProject({ body = true, selected, sourceView = "headshot" } = {}) {
  const project = await createProject({ name: "Frozen cast reference", castPolicy: "single" });
  const shot = await addShot(project.id, { prompt: "A signal being above rings" });
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await fs.readFile(dbFile, "utf8"));
  const stored = db.projects.find((entry) => entry.id === project.id);
  const sourceRef = { filename: sourceView === "body" ? "body.png" : "headshot.png", subfolder: "characters", type: "output" };
  stored.shots[0].castMemberIds = ["zero"];
  if (selected) stored.shots[0].conditionedReferenceView = selected;
  stored.castDescriptors = { zero: {
    name: "Zero", description: "Filaments and a ribbon tail", image: sourceRef, turnarounds: [],
    sourceArtifact: {
      ref: sourceRef, artifactId: `sha256:${"a".repeat(64)}`, artifactSha256: "a".repeat(64), byteLength: 100,
      provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: sourceView }, selectedAt: "2026-09-04T00:00:00.000Z",
    },
    ...(body ? { viewArtifacts: { body: {
      ref: { filename: "body.png", subfolder: "characters", type: "output" }, sha256: "b".repeat(64), byteLength: 200,
    } } } : {}),
  } };
  // Fixture setup is confined to the disposable store established by setup.mjs.
  await fs.writeFile(dbFile, JSON.stringify(db));
  return { project: stored, shot: stored.shots[0], shotId: shot.id };
}

async function patchThroughRoute(projectId, shotId, patch) {
  return PATCH(new Request(`http://localhost/api/projects/${projectId}/shots/${shotId}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
  }), { params: Promise.resolve({ projectId, shotId }) });
}

// tests/setup.mjs supplies BOTH disposable store roots and a sandbox database.
test("a conditioned reference choice crosses the public edit seam and survives a reload and later edit", async () => {
  const project = await createProject({ name: "Reference selection persistence", castPolicy: "single" });
  const shot = await addShot(project.id, { prompt: "A signal being above luminous rings" });
  const patch = pickShotEdit({ conditionedReferenceView: "source", keyframe: { filename: "forged.png" } });
  assert.deepEqual(patch, { conditionedReferenceView: "source" });
  assert.equal(validateShotPatch(patch), null);
  await updateShot(project.id, shot.id, patch);
  await updateShot(project.id, shot.id, { label: "A later edit" });
  assert.equal((await getProject(project.id)).shots[0].conditionedReferenceView, "source");
});

test("the shot PATCH refuses Full Body without one verified cast member and keeps the shot editable", async () => {
  const project = await createProject({ name: "Unavailable body", castPolicy: "single" });
  const shot = await addShot(project.id, { prompt: "Light above rings" });
  const refused = await patchThroughRoute(project.id, shot.id, { conditionedReferenceView: "body" });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /exactly one cast character/);
  assert.equal((await getProject(project.id)).shots[0].conditionedReferenceView, undefined);
  const saved = await patchThroughRoute(project.id, shot.id, { conditionedReferenceView: "source" });
  assert.equal(saved.status, 200);
});

test("public edits accept only Selected source or Full Body, never an unknown reference view", () => {
  for (const value of ["source", "body"]) {
    assert.equal(validateShotPatch(pickShotEdit({ conditionedReferenceView: value })), null);
  }
  for (const value of ["side", "", null, false, {}, 1]) {
    assert.match(validateShotPatch(pickShotEdit({ conditionedReferenceView: value })) ?? "", /conditionedReferenceView/);
  }
});

test("the actual PATCH stores Full Body through a later prompt refresh without rewriting cast authority", async () => {
  const { project, shotId } = await frozenCastProject();
  const before = structuredClone(project.castDescriptors);
  const saved = await patchThroughRoute(project.id, shotId, { conditionedReferenceView: "body" });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).shot.conditionedReferenceView, "body");
  await updateShot(project.id, shotId, { prompt: "The same signal being farther out among rings" });
  const reloaded = await getProject(project.id);
  assert.equal(reloaded.shots[0].conditionedReferenceView, "body");
  assert.deepEqual(reloaded.castDescriptors, before);
});

test("a stored missing Full Body does not trap editing or switching back to Selected source", async () => {
  const { project, shotId } = await frozenCastProject({ body: false, selected: "body" });
  const unchanged = await patchThroughRoute(project.id, shotId, { conditionedReferenceView: "body", label: "Same unavailable source" });
  assert.equal(unchanged.status, 200, "an unchanged unavailable choice must not block other edits");
  const edit = await patchThroughRoute(project.id, shotId, { label: "Still editable" });
  assert.equal(edit.status, 200);
  const recovered = await patchThroughRoute(project.id, shotId, { conditionedReferenceView: "source" });
  assert.equal(recovered.status, 200);
  assert.equal((await getProject(project.id)).shots[0].conditionedReferenceView, "source");
});

test("a new Full Body selection still refuses when the frozen cast descriptor has no adopted body", async () => {
  const { project, shotId } = await frozenCastProject({ body: false });
  const refused = await patchThroughRoute(project.id, shotId, { conditionedReferenceView: "body" });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /no verified adopted Full Body/);
});

test("identity bound to Full Body is a verified Full Body without a separate adoption", async () => {
  const { project, shotId } = await frozenCastProject({ body: false, sourceView: "body" });
  const saved = await patchThroughRoute(project.id, shotId, { conditionedReferenceView: "body" });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).shot.conditionedReferenceView, "body");
});
