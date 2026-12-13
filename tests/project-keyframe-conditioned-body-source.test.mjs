import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { admitProjectKeyframeConditionedWorkflowPackage } from "@/lib/projects/project-keyframe-conditioned-workflow-package-server";
import { createWorkflowPackageJobAdmitting } from "@/lib/projects/gpu-job-store";
import { registerWorkflowPackageRunInputBundleInCurrentTransaction } from "@/lib/projects/workflow-package-run-inputs";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { projectKeyframeConditionedEligibility } from "@/lib/projects/project-keyframe-conditioned-policy";
import { createProjectKeyframeConditionedWorkflowPackagePayload, assertProjectKeyframeConditionedWorkflowPackagePayload } from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const head = {
  ref: ref("head.png", "characters/zero"),
  artifactId: `sha256:${"a".repeat(64)}`,
  artifactSha256: "a".repeat(64), byteLength: 100,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "headshot" },
  selectedAt: "2026-09-07T12:00:00.000Z",
};
const body = { ref: ref("body.png", "characters/zero"), sha256: "b".repeat(64), byteLength: 200 };
function fixture(view = "body") {
  const shot = mkShot({ id: "body-source-shot", castMemberIds: ["zero"] });
  Object.assign(shot, { conditionedReferenceView: view, prompt: "  Show the subject from Image 1 amid rings.\r\nExactly.\t ", seed: 919157714 });
  const project = mkProject([shot], { id: "body-source-project", promptEnhance: false,
    castDescriptors: { zero: { name: "Zero", description: "A filament being with a ribbon tail.", image: head.ref, sourceArtifact: structuredClone(head), viewArtifacts: { body: structuredClone(body) } } } });
  return { project, shot };
}

test("explicit adopted Full Body freezes its own provenance and hash as the only conditioned image", () => {
  const { project, shot } = fixture();
  const before = structuredClone(project);
  const eligibility = projectKeyframeConditionedEligibility(project, shot);
  assert.equal(eligibility.eligible, true);
  assert.equal(eligibility.sourceArtifactId, `sha256:${body.sha256}`, "eligibility must advertise the Full Body bytes");
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot);
  assert.equal(source.version, 3);
  assert.equal(source.referenceView, "body");
  assert.equal(source.rawPrompt, shot.prompt);
  assert.equal(source.characterAuthority.kind, "qwen-image-edit-adopted-body");
  assert.deepEqual(source.characterAuthority.snapshot.sourceArtifact, {
    ref: body.ref, artifactId: `sha256:${body.sha256}`, artifactSha256: body.sha256,
    byteLength: body.byteLength, selectedFrom: { kind: "frozen-adopted-view", view: "body" },
  });
  assert.deepEqual(parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(source), source);
  assert.deepEqual(project, before, "choosing a Shot input must not rewrite the library-derived descriptor");
});

test("governed body admission verifies and stages the frozen Full Body bytes into the receipt", async () => {
  const { project, shot } = fixture();
  const bytes = Buffer.from("the adopted Full Body test artifact");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  project.castDescriptors.zero.viewArtifacts.body = { ref: body.ref, sha256, byteLength: bytes.length };
  const sourcePath = path.join(process.env.COMFY_OUTPUT_DIR, body.ref.subfolder, body.ref.filename);
  await fs.mkdir(path.dirname(sourcePath), { recursive: true });
  await fs.writeFile(sourcePath, bytes);
  const runId = "423e4567-e89b-42d3-a456-426614174000";
  let durableJob;
  let prepared;
  let events;
  let workerStarts = 0;
  const projection = await admitProjectKeyframeConditionedWorkflowPackage({ projectId: project.id, shotId: shot.id }, {
    getProject: async () => structuredClone(project),
    readJobs: () => ({ active: null, latest: null, error: null }),
    resolveAuthorship: async () => exactPromptAuthorshipEvidence({ projectId: project.id, shotId: shot.id, prompt: shot.prompt }),
    verifySource: async () => { assert.fail("body admission must not validate a body as a selected headshot"); },
    createAdmitting(input) { durableJob = createWorkflowPackageJobAdmitting(input); return durableJob; },
    registerInputBundle(input) { prepared = input.prepared; events = input.receiptEvents; return registerWorkflowPackageRunInputBundleInCurrentTransaction(input); },
    claimShot: async () => ({ outcome: "claimed", shot }),
    activate: () => ({ ...durableJob, status: "queued" }),
    project: async () => ({ runId, projectId: project.id, shot, phase: "queued" }),
    ensureWorker() { workerStarts += 1; },
    randomUuid: () => runId,
  }).catch((error) => { throw error.cause ?? error; });
  assert.equal(projection.runId, runId);
  assert.equal(workerStarts, 1);
  assert.equal(durableJob.payload.recipe.version, "2");
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].sha256, sha256);
  assert.equal(prepared[0].byteLength, bytes.length);
  assert.ok(JSON.stringify(events).includes(sha256), "receipt must bind the staged body hash");
  const selector = durableJob.payload.bindings.find((binding) => binding.slotId === "referenceImage").value;
  assert.deepEqual(await fs.readFile(path.join(process.env.COMFY_INPUT_DIR, selector)), bytes);
});

test("body recipe 2 binds the same graph and exact authored prompt, and refuses recipe/source confusion", () => {
  const { project, shot } = fixture();
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot);
  const runId = "323e4567-e89b-42d3-a456-426614174000";
  const promptAuthorship = exactPromptAuthorshipEvidence({ projectId: project.id, shotId: shot.id, prompt: shot.prompt });
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({ runId, source, promptAuthorship });
  assert.equal(payload.recipe.version, "2");
  assert.equal(payload.bindings.find((binding) => binding.slotId === "prompt").value, shot.prompt);
  assert.match(payload.bindings.find((binding) => binding.slotId === "referenceImage").value, new RegExp(body.sha256));
  const legacy = fixture("source");
  const oldSource = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(legacy.project, legacy.shot);
  const oldPayload = createProjectKeyframeConditionedWorkflowPackagePayload({ runId, source: oldSource, promptAuthorship });
  assert.deepEqual(payload.package, oldPayload.package);
  assert.deepEqual(payload.modelManifest, oldPayload.modelManifest);
  assert.equal(oldPayload.recipe.version, "1");
  assert.throws(() => assertProjectKeyframeConditionedWorkflowPackagePayload({ ...payload, recipe: oldPayload.recipe }), /unsupported/);
  assert.throws(() => assertProjectKeyframeConditionedWorkflowPackagePayload({ ...oldPayload, recipe: payload.recipe }), /unsupported/);
  const changedPrompt = structuredClone(payload);
  changedPrompt.bindings.find((binding) => binding.slotId === "prompt").value = `Preserve Image 1. ${shot.prompt}`;
  assert.throws(() => assertProjectKeyframeConditionedWorkflowPackagePayload(changedPrompt), /prompt, seed, raster/);
});

test("the explicit Full Body choice never falls back to a headshot, another character or an unverified view", () => {
  const mutations = [
    ["missing body", (project) => { delete project.castDescriptors.zero.viewArtifacts; }],
    ["unverified turnaround", (project) => { delete project.castDescriptors.zero.viewArtifacts; project.castDescriptors.zero.turnarounds = [body.ref]; }],
    ["other character's body", (project) => { project.castDescriptors.other = structuredClone(project.castDescriptors.zero); delete project.castDescriptors.zero.viewArtifacts; }],
    ["bad hash", (project) => { project.castDescriptors.zero.viewArtifacts.body.sha256 = "wrong"; }],
    ["bad length", (project) => { project.castDescriptors.zero.viewArtifacts.body.byteLength = 0; }],
    ["unsafe locator", (project) => { project.castDescriptors.zero.viewArtifacts.body.ref.filename = "../other.png"; }],
    ["missing cast identity", (project) => { delete project.castDescriptors.zero.sourceArtifact; }],
    ["two cast", (project, shot) => { project.castDescriptors.other = structuredClone(project.castDescriptors.zero); shot.castMemberIds.push("other"); }],
    ["uncast", (_project, shot) => { shot.castMemberIds = []; }],
  ];
  for (const [label, mutate] of mutations) {
    const { project, shot } = fixture();
    mutate(project, shot);
    const eligibility = projectKeyframeConditionedEligibility(project, shot);
    assert.equal(eligibility.eligible, false, label);
    assert.equal(eligibility.sourceArtifactId, null, label);
    assert.throws(() => createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot), undefined, label);
  }
});

test("body snapshot recovery refuses false source provenance and cross-version key sets", () => {
  const { project, shot } = fixture();
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot);
  for (const mutate of [
    (value) => { value.version = 1; },
    (value) => { delete value.referenceView; },
    (value) => { value.referenceView = "source"; },
    (value) => { value.characterAuthority.kind = "qwen-image-edit-source-artifact"; },
    (value) => { value.characterAuthority.snapshot.sourceArtifact.selectedFrom = { kind: "managed-view", view: "headshot" }; },
    (value) => { value.characterAuthority.snapshot.sourceArtifact.selectedFrom.kind = "managed-view"; },
    (value) => { value.characterAuthority.snapshot.sourceArtifact.selectedAt = head.selectedAt; },
    (value) => { value.characterAuthority.snapshot.sourceArtifact.artifactId = head.artifactId; },
    (value) => { value.secondCharacterAuthority = structuredClone(value.characterAuthority); },
  ]) {
    const invalid = structuredClone(source);
    mutate(invalid);
    assert.throws(() => parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(invalid));
  }
  const changed = structuredClone(source);
  changed.characterAuthority.snapshot.sourceArtifact.byteLength += 1;
  assert.notEqual(projectKeyframeConditionedWorkflowPackageSourceSha256(source), projectKeyframeConditionedWorkflowPackageSourceSha256(changed));
  const implicit = fixture(undefined);
  delete implicit.shot.conditionedReferenceView;
  const explicit = fixture("source");
  assert.deepEqual(createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(implicit.project, implicit.shot),
    createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(explicit.project, explicit.shot));
});

test("missing or changed Full Body bytes refuse before compilation, staging or ledger admission", async () => {
  for (const observed of [null, { sha256: head.artifactSha256, byteLength: body.byteLength }, { sha256: body.sha256, byteLength: body.byteLength + 1 }]) {
    const { project, shot } = fixture();
    const reached = [];
    await assert.rejects(admitProjectKeyframeConditionedWorkflowPackage({ projectId: project.id, shotId: shot.id }, {
      getProject: async () => project,
      identifyArtifact: async () => { if (!observed) throw new Error("missing"); return observed; },
      compile: async () => { reached.push("compile"); throw new Error("unexpected compile"); },
      stageInput: async () => { reached.push("stage"); throw new Error("unexpected stage"); },
      createAdmitting: () => { reached.push("admit"); throw new Error("unexpected admit"); },
    }), (error) => error.code === "source-conflict" && /Full Body is missing or its bytes changed/.test(error.message));
    assert.deepEqual(reached, []);
  }
});
