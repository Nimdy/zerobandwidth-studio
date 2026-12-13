import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import * as C from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import * as U from "@/lib/projects/project-keyframe-workflow-package-union";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import { Z_IMAGE_TURBO_MODEL_MANIFEST } from "@/lib/comfy/z-image-turbo";

export const RUN = "11111111-1111-4111-8111-111111111111";
export function acceptedDirection(inputs = [], overrides = {}) {
  const content = { version: 1, exactInstruction: "  A hand-painted paper landscape.\nKeep the brush texture — 銀.  ", inputs,
    treatment: { mode: "custom", text: "Opaque gouache on paper." }, compositionText: "A wide landscape", subjectText: "", ...overrides };
  return { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-09-08T00:00:00.000Z" };
}
export function artistProject(direction = acceptedDirection()) {
  return mkProject([{ ...mkShot({ id: "s1", index: 1, prompt: "LEGACY PROMPT MUST NOT RUN" }), stillDirection: direction }]);
}

test("accepted artist instructions bind exact bytes to the existing text package without inherited look or motion prose", () => {
  const project = artistProject();
  project.colorWorld = "Unrelated neon";
  project.shots[0].motionPrompt = "Move the camera";
  const source = C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0]);
  const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source });
  assert.equal(payload.recipe.id, "project-keyframe-artist-intent");
  assert.equal(payload.recipe.version, "1");
  assert.equal(payload.engine, "z-image");
  assert.equal(payload.package.artifactId, "z-image-turbo");
  assert.equal(payload.resource.type, "project-keyframe");
  assert.equal(payload.bindings.find(x => x.slotId === "prompt").value, project.shots[0].stillDirection.exactInstruction);
  assert.deepEqual(payload.bindings.map(x => x.slotId).sort(), ["height", "outputPrefix", "prompt", "seed", "width"]);
  assert.equal(payload.intent.directionRevision, project.shots[0].stillDirection.revision);
  assert.equal(payload.resource.sourceSha256, C.projectKeyframeArtistSourceSha256(source));
});

function input(index, kind = "character") {
  return { role: kind === "character" ? "identity" : "composition",
    origin: kind === "character" ? { kind, characterId: `c${index}`, view: "source" }
      : { kind: "drawing", panelId: "p1", runId: "drawing-run" },
    ref: { filename: `source-${index}.PNG`, subfolder: "art", type: "output" }, sha256: String(index).repeat(64), byteLength: index * 20 };
}
function sourceWithInputs(inputs) {
  const project = artistProject();
  return C.parseProjectKeyframeArtistSourceSnapshot({ ...C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0]), direction: acceptedDirection(inputs) });
}
test("one or two chosen images select the matching existing Qwen graph, declared roles and exact prompt slot", async () => {
  for (const inputs of [[input(1)], [input(1, "drawing"), input(2)], [input(1), input(2)]]) {
    const source = sourceWithInputs(inputs);
    const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source });
    assert.equal(payload.package.artifactId, inputs.length === 1 ? "qwen-image-edit-2511-project-keyframe" : "qwen-image-edit-2511-project-keyframe-two-reference");
    assert.equal(payload.engine, "qwen-image-edit");
    for (const [i, chosen] of inputs.entries()) {
      const expected = planWorkflowPackageRunInputLocator({ runId: RUN, role: i ? "second-source-image" : "source-image", ordinal: 0, sha256: chosen.sha256, extension: "png" });
      assert.equal(payload.bindings.find(b => b.slotId === (i ? "secondReferenceImage" : "referenceImage")).value, expected.selector);
    }
    const compiled = await compileWorkflowPackage({ ...payload.package, bindings: payload.bindings });
    const promptSlot = compiled.receipt.slots.find(slot => slot.name === "prompt");
    let graphValue = compiled.workflow;
    for (const key of promptSlot.path) graphValue = graphValue[key];
    assert.equal(graphValue, source.direction.exactInstruction);
    assert.deepEqual(U.projectKeyframeWorkflowPackageSourceIdentity(payload), { kind: "artist-intent", projectId: source.projectId, shotId: source.shotId });
    assert.deepEqual(U.projectProjectKeyframeWorkflowPackageRunIdentity(payload, { id: RUN, projectId: source.projectId, shotId: source.shotId, stage: "keyframe", resourceType: "project-keyframe", resourceId: source.shotId }), payload);
  }
});

test("artist source staleness tracks accepted direction, seed and media, while unrelated motion/board edits and ownership do not change source", () => {
  const project = artistProject();
  const before = C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0]);
  const hash = C.projectKeyframeArtistSourceSha256(before);
  project.shots[0].prompt = "edited legacy prose";
  project.shots[0].motionPrompt = "new clip movement";
  project.shots[0].durationSeconds = 8;
  project.colorWorld = "new palette";
  project.shots[0].status = "queued";
  project.shots[0].promptId = RUN;
  assert.equal(C.projectKeyframeArtistSourceSha256(C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0])), hash);
  project.shots[0].seed++;
  assert.notEqual(C.projectKeyframeArtistSourceSha256(C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0])), hash);
  project.shots[0].seed--;
  project.shots[0].keyframe = { filename: "new.png", subfolder: "", type: "output" };
  assert.notEqual(C.projectKeyframeArtistSourceSha256(C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0])), hash);
  assert.equal(C.projectKeyframeArtistSourceSha256(before), hash, "the already stored snapshot remains detached and readable");
  assert.throws(() => C.createProjectKeyframeArtistSourceSnapshot(project, { ...project.shots[0], stillDirection: null }), /accept/);
});

for (const [name, mutate] of [
  ["exact prompt", p => { p.bindings.find(b => b.slotId === "prompt").value += "\nHidden cinematic finish."; }],
  ["input order", p => { const a = p.bindings.find(b => b.slotId === "referenceImage"); const b = p.bindings.find(b => b.slotId === "secondReferenceImage"); [a.value, b.value] = [b.value, a.value]; }],
  ["missing second input", p => { p.bindings = p.bindings.filter(b => b.slotId !== "secondReferenceImage"); }],
  ["wrong package", p => { p.package = C.projectKeyframeArtistPackageFor(sourceWithInputs([input(1)])); }],
  ["wrong engine", p => { p.engine = "z-image"; }],
  ["model authority", p => { p.modelManifest = structuredClone(Z_IMAGE_TURBO_MODEL_MANIFEST); }],
  ["recipe version", p => { p.recipe.version = "2"; }],
  ["source hash", p => { p.resource.sourceSha256 = "f".repeat(64); }],
  ["intent revision", p => { p.intent.directionRevision = "f".repeat(64); }],
  ["instruction digest", p => { p.intent.exactInstructionSha256 = "f".repeat(64); }],
  ["acceptance time", p => { p.intent.acceptedAt = "2026-09-09T00:00:00.000Z"; }],
  ["unknown source key", p => { p.resource.sourceSnapshot.hidden = true; }],
  ["unaccepted edit", p => { p.resource.sourceSnapshot.direction.exactInstruction += " extra"; }],
  ["canvas", p => { p.bindings.find(b => b.slotId === "width").value = 512; }],
  ["output scope", p => { p.bindings.find(b => b.slotId === "outputPrefix").value = "keyframe/wrong"; }],
]) test(`artist contract refuses ${name} drift`, () => {
  const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: sourceWithInputs([input(1), input(2)]) });
  mutate(payload);
  assert.throws(() => C.assertProjectKeyframeArtistWorkflowPackagePayload(payload));
});

test("artist source parser rejects unaccepted edits independently of payload binding checks", () => {
  const source = sourceWithInputs([input(1)]);
  const changed = structuredClone(source);
  changed.direction.exactInstruction += " A new instruction.";
  assert.throws(() => C.parseProjectKeyframeArtistSourceSnapshot(changed), /revision/);
  for (const patch of [{ version: 2 }, { width: 511 }, { seed: -1 }, { projectId: "../outside" }, { hidden: true }]) {
    assert.throws(() => C.parseProjectKeyframeArtistSourceSnapshot({ ...source, ...patch }));
  }
});

test("artist Run identity cannot reuse another Run's frozen inputs or output namespace", () => {
  const source = sourceWithInputs([input(1)]);
  const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source });
  const run = { id: RUN, projectId: source.projectId, shotId: source.shotId, stage: "keyframe", resourceType: "project-keyframe", resourceId: source.shotId };
  U.assertProjectKeyframeWorkflowPackageRunIdentity(payload, run);
  for (const wrong of [{ id: "22222222-2222-4222-8222-222222222222" }, { shotId: "other", resourceId: "other" }, { projectId: "other" }, { stage: "clip" }]) {
    assert.throws(() => U.assertProjectKeyframeWorkflowPackageRunIdentity(payload, { ...run, ...wrong }));
  }
});
