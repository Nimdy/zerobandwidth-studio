import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { ltxMsrFrozenRef } from "@/lib/projects/ltx-msr-input-contract";
import { createServerOwnedLtxReferenceChaosIntent } from "@/lib/projects/run-evidence";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
import { createLtxReferenceJobSnapshot, ltxReferenceAdmissionDivergence, ltxReferenceSnapshotDivergence } from "@/lib/projects/ltx-reference-snapshot";
import { commitLtxReferenceEnqueueClaim, getProject } from "@/lib/projects/store";

const RUN = "11111111-1111-4111-8111-111111111111";
function fixture() {
  const shot = mkShot({ id: "shot-cas", keyframe: ref("opening.png"), castMemberIds: ["one", "two"] });
  const refs = [ref("one.png", "cast"), ref("two.png", "cast")];
  const project = mkProject([shot], { id: "project-msr-cas", slug: "project-msr-cas", castPolicy: "ensemble", castDescriptors: {
    one: { id: "one", name: "One", image: refs[0] },
    two: { id: "two", name: "Two", sourceArtifact: {
      ref: refs[1], artifactId: `sha256:${"a".repeat(64)}`, artifactSha256: "a".repeat(64), byteLength: 20,
      provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-07T00:00:00.000Z",
    } },
  } });
  const msrInputs = { version: 1, subjects: refs.map((source, index) => {
    const slot = index ? "msrReference2" : "msrReference1";
    return { slot, characterId: index ? "two" : "one", source, frozen: ltxMsrFrozenRef(RUN, slot, source), identity: { sha256: "a".repeat(64), byteLength: 20 } };
  }) };
  const frozen = { filename: `ltx_reference_${RUN}.png`, subfolder: "", type: "input" };
  const identity = { sha256: "b".repeat(64), byteLength: 100 };
  const evidence = createServerOwnedLtxReferenceChaosIntent({ current: {
    workflowPackageId: "ltx25-msr-two-stage", runId: RUN, recordedAt: "2026-09-07T00:00:00.000Z", projectId: project.id, shotId: shot.id,
    prompt: shot.prompt, referenceImage: frozen.filename, seed: shot.seed, outputPrefix: ltxReferenceOutputPrefix(project, shot),
    frozenReferenceSha256: identity.sha256, frozenReferenceByteLength: identity.byteLength, msrInputs,
    promptAuthorship: { version: 1, kind: "exact", state: "exact", projectId: project.id, shotId: shot.id, currentPromptSha256: sha256Hex(shot.prompt) },
  } });
  const snapshot = createLtxReferenceJobSnapshot(project, shot, identity, frozen, evidence);
  return { project, shot, snapshot };
}
async function claim(project, snapshot) {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR, "both test stores are isolated");
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return commitLtxReferenceEnqueueClaim(project.id, project.shots[0].id, snapshot, RUN, { status: "queued", stage: "clip", promptId: RUN });
}

const changes = [
  ["cast order", (project, shot) => { shot.castMemberIds.reverse(); }],
  ["cast identity", (project, shot) => { project.castDescriptors.three = { ...project.castDescriptors.one, id: "three" }; shot.castMemberIds[0] = "three"; }],
  ["removed cast source", project => { delete project.castDescriptors.two; }],
  ["source filename", project => { project.castDescriptors.two.sourceArtifact.ref.filename = "replacement.png"; }],
  ["source subfolder", project => { project.castDescriptors.two.sourceArtifact.ref.subfolder = "replacement"; }],
  ["source type", project => { project.castDescriptors.two.sourceArtifact.ref.type = "input"; }],
  ["source digest at the same locator", project => { project.castDescriptors.two.sourceArtifact.artifactSha256 = "c".repeat(64); }],
  ["source byte length at the same locator", project => { project.castDescriptors.two.sourceArtifact.byteLength += 1; }],
  ["legacy image source", project => { project.castDescriptors.one.image.filename = "replacement.png"; }],
];
for (const [property, mutate] of changes) {
  test(`MSR locked admission refuses changed ${property} while execution retains admitted bytes`, async () => {
    const { project, shot, snapshot } = fixture(); mutate(project, shot);
    const result = await claim(project, snapshot);
    assert.equal(result.outcome, "stale");
    assert.deepEqual(ltxReferenceAdmissionDivergence(snapshot, project, shot), ["MSR cast sources"]);
    assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, shot), [], "later execution never re-resolves mutable cast inputs");
    assert.equal((await getProject(project.id)).shots[0].promptId, shot.promptId, "stale claim never takes ownership");
  });
}

test("MSR locked admission accepts the exact frozen cast after unrelated descriptor edits", async () => {
  const { project, shot, snapshot } = fixture();
  project.castDescriptors.two.name = "Renamed";
  project.castDescriptors.two.description = "Updated planning words";
  project.castDescriptors.two.image = ref("unused-fallback.png");
  shot.direction = { version: 1, framing: "close-up", camera: "locked", blocking: "centered", lighting: "soft" };
  assert.deepEqual(ltxReferenceAdmissionDivergence(snapshot, project, shot), []);
  assert.equal((await claim(project, snapshot)).outcome, "claimed");
  assert.equal((await getProject(project.id)).shots[0].promptId, RUN);
});

test("legacy snapshots retain their prior admission comparison without new MSR authority", async () => {
  const { project, shot, snapshot } = fixture();
  const legacy = { ...snapshot, version: 2 }; delete legacy.intent; delete legacy.msrInputs;
  shot.castMemberIds.reverse();
  assert.deepEqual(ltxReferenceAdmissionDivergence(legacy, project, shot), []);
  assert.equal((await claim(project, legacy)).outcome, "claimed");
});
