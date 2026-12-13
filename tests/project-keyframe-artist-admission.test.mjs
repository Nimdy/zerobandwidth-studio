import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { getJob } from "@/lib/projects/gpu-job-store";
import { stageWorkflowPackageRunInput, discardUnregisteredWorkflowPackageRunInputBundle } from "@/lib/projects/workflow-package-run-inputs";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import { appendDirectorMessage } from "@/lib/projects/director";
import { createProjectKeyframeArtistSourceSnapshot } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import { createDirectorProductionStillAuthorization, readDirectorProductionStillAuthorizations, productionStillAuthorizationSourceSha,
  appendDirectorExecutionBudgetIncrement } from "@/lib/director/execution-budget";

const RUN = "41111111-1111-4111-8111-111111111111";
function fixture(id = "artist-admission-project") {
  const content = { version: 1, exactInstruction: "  Ink landscape.\nNo automatic extra words.  ", inputs: [],
    treatment: { mode: "custom", text: "Ink" }, compositionText: "Landscape", subjectText: "" };
  return mkProject([{ ...mkShot({ id: "artist-shot", index: 1 }), stillDirection: { ...content,
    revision: stableJsonSha256(content), acceptedAt: "2026-09-08T00:00:00.000Z" } }], { id });
}
async function authorizedFixture() {
  const project = fixture(`budget-${randomUUID()}`), shot = project.shots[0];
  const source = createProjectKeyframeArtistSourceSnapshot(project, shot);
  const target = { shotId: shot.id, sourceSha: productionStillAuthorizationSourceSha(source), directionRevision: source.direction.revision };
  const user = await appendDirectorMessage(project.id, { role: "user", shotId: null, shotLabel: null, text: "Authorize one still for these exact inputs." });
  const grant = createDirectorProductionStillAuthorization({ projectId: project.id, requestId: randomUUID(), userMessageId: user.id, maxNewRuns: 1, targets: [target] });
  return { project, grant, target };
}

test("Director still admission atomically charges once, reconnects the same Run and refuses another generation without allowance", async () => {
  const { project, grant } = await authorizedFixture(), runId = randomUUID(), requestId = randomUUID();
  const directorAuthorization = { authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha, requestId };
  let compiles = 0;
  const deps = dependencies(project, runId, { compile: async request => { compiles++; return compileWorkflowPackage(request); } });
  const input = { projectId: project.id, shotId: project.shots[0].id, directorAuthorization };
  assert.equal((await admitProjectKeyframeArtistWorkflowPackage(input, deps)).runId, runId);
  assert.equal(readDirectorProductionStillAuthorizations(project.id)[0].usedRuns, 1);
  assert.equal((await admitProjectKeyframeArtistWorkflowPackage(input, deps)).runId, runId);
  assert.equal(compiles, 1, "same-Run recovery must neither compile nor admit another generation");
  assert.equal(readDirectorProductionStillAuthorizations(project.id)[0].usedRuns, 1);
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ ...input, directorAuthorization: { ...directorAuthorization, requestId: randomUUID() } }, deps), /no remaining.*units/i);
  assert.equal(compiles, 1);
  const user = await appendDirectorMessage(project.id, { role: "user", shotId: null, shotLabel: null, text: "Add one new still Run to this exact budget." });
  const increment = { projectId: project.id, kind: "production-stills", authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha,
    requestId: randomUUID(), userMessageId: user.id, additionalNewRuns: 1 };
  appendDirectorExecutionBudgetIncrement(increment); appendDirectorExecutionBudgetIncrement(increment);
  assert.equal(readDirectorProductionStillAuthorizations(project.id)[0].remainingNewRuns, 1);
  project.shots[0].seed++;
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ ...input, directorAuthorization: { ...directorAuthorization, requestId: randomUUID() } }, deps), /outside.*authorization/i);
  assert.equal(readDirectorProductionStillAuthorizations(project.id)[0].usedRuns, 1);
});

test("failed receipt initialization rolls back both the Director charge and proposed Run", async () => {
  const { project, grant } = await authorizedFixture(), runId = randomUUID();
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id,
    directorAuthorization: { authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha, requestId: randomUUID() } },
  dependencies(project, runId, { prepareReceipt() { throw new Error("Synthetic receipt failure"); } })), /could not be committed/i);
  assert.equal(getJob(runId), null);
  assert.equal(readDirectorProductionStillAuthorizations(project.id)[0].usedRuns, 0);
});
test("artist text admission creates a real scoped ledger Run and receipt with exact accepted instruction, then claims once", async () => {
  const project = fixture();
  const claims = [];
  let kicks = 0;
  const result = await admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id }, {
    getProject: async () => structuredClone(project), randomUuid: () => RUN,
    compile: request => compileWorkflowPackage(request, { workflowsDir: new URL("../templates", import.meta.url).pathname }),
    claimShot: async (...args) => { claims.push(args); return { outcome: "claimed", shot: project.shots[0] }; },
    ensureWorker: () => { kicks++; },
    project: async () => ({ runId: RUN, shot: project.shots[0], phase: "queued" }),
  });
  assert.equal(result.runId, RUN);
  assert.equal(getJob(RUN).status, "queued");
  assert.equal(claims.length, 1);
  assert.equal(claims[0][4], "artist-intent");
  assert.equal(kicks, 1);
  const job = getJob(RUN);
  assert.equal(job.payload.bindings.find(x => x.slotId === "prompt").value, project.shots[0].stillDirection.exactInstruction);
  const receipt = readWorkflowPackageRuntimeCheckpoint({ runId: RUN, evidenceEpoch: job.payload.evidenceEpoch });
  assert.equal(receipt.packageId, "z-image-turbo");
  assert.equal(receipt.slots.find(slot => slot.name === "prompt").expected, project.shots[0].stillDirection.exactInstruction);
  assert.equal(receipt.inputs.length, 0);
});

async function imageFixture() {
  const project = fixture(`artist-${randomUUID()}`);
  const shot = project.shots[0];
  const inputs = [];
  project.castDescriptors = {};
  shot.castMemberIds = ["c1", "c2"];
  for (const characterId of shot.castMemberIds) {
    const bytes = Buffer.from(`isolated exact source ${project.id}/${characterId}`);
    const ref = { filename: `${project.id}-${characterId}.png`, subfolder: "", type: "output" };
    await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.filename), bytes);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    inputs.push({ role: "identity", origin: { kind: "character", characterId, view: "source" }, ref, sha256, byteLength: bytes.length });
    project.castDescriptors[characterId] = { name: characterId, description: "Artist's subject", image: ref, turnarounds: [],
      sourceArtifact: { ref, artifactId: `sha256:${sha256}`, artifactSha256: sha256, byteLength: bytes.length,
        provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-08T00:00:00.000Z" } };
  }
  const content = { ...shot.stillDirection, inputs };
  delete content.acceptedAt; delete content.revision;
  shot.stillDirection = { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-09-08T00:00:00.000Z" };
  return project;
}
function dependencies(project, runId, extra = {}) {
  return { getProject: async () => structuredClone(project), randomUuid: () => runId,
    claimShot: async () => ({ outcome: "claimed", shot: project.shots[0] }), ensureWorker() {},
    project: async () => ({ runId, shot: project.shots[0], phase: "queued" }), ...extra };
}
test("artist Qwen admission freezes both exact inputs and receipts each declared slot in the real ledger transaction", async () => {
  const project = await imageFixture();
  const runId = randomUUID();
  const staged = [];
  await admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id }, dependencies(project, runId, {
    stageInput: async request => { const result = await stageWorkflowPackageRunInput(request); staged.push(result); return result; },
  }));
  const job = getJob(runId);
  assert.equal(job.status, "queued");
  assert.equal(job.payload.package.artifactId, "qwen-image-edit-2511-project-keyframe-two-reference");
  const checkpoint = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch });
  assert.deepEqual(await discardUnregisteredWorkflowPackageRunInputBundle(staged), { outcome: "durable-owner-exists" });
  assert.equal(checkpoint.inputs.length, 2);
  for (const [index, accepted] of project.shots[0].stillDirection.inputs.entries()) {
    const role = index ? "second-source-image" : "source-image";
    const binding = checkpoint.inputs.find(input => input.role === role);
    assert.equal(binding.state, "present");
    assert.equal(binding.identity.sha256, accepted.sha256);
    assert.equal(binding.identity.byteLength, accepted.byteLength);
    const bytes = await fs.readFile(path.join(process.env.COMFY_INPUT_DIR, binding.identity.locator.subfolder, binding.identity.locator.filename));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), accepted.sha256);
    assert.equal(job.payload.bindings.find(x => x.slotId === (index ? "secondReferenceImage" : "referenceImage")).value,
      `${binding.identity.locator.subfolder}/${binding.identity.locator.filename}`);
  }
});

test("a second-input staging failure cleans the first unpublished input and does not create a Run", async () => {
  const project = await imageFixture();
  const runId = randomUUID();
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id }, dependencies(project, runId, {
    stageInput: async request => {
      if (request.role === "second-source-image") throw Error("unavailable second source");
      return stageWorkflowPackageRunInput(request);
    },
  })), error => error.code === "source-conflict");
  assert.equal(getJob(runId), null);
  await assert.rejects(fs.access(path.join(process.env.COMFY_INPUT_DIR, "zerobandwidth-runs", runId)), { code: "ENOENT" });
});

test("active ownership and a mismatched compiler manifest refuse before staging or admission", async () => {
  for (const property of ["active", "manifest"]) {
    const project = fixture(`artist-${randomUUID()}`);
    const runId = randomUUID();
    let staged = 0;
    const deps = dependencies(project, runId, {
      stageInput: async () => { staged++; throw Error("must not stage"); },
      ...(property === "active" ? { readJobs: () => ({ active: { id: "other" } }) }
        : { compile: async request => ({ ...await compileWorkflowPackage(request), modelManifest: undefined }) }),
    });
    await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id }, deps),
      error => error.code === (property === "active" ? "active-run" : "package-unavailable"));
    assert.equal(staged, 0);
    assert.equal(getJob(runId), null);
  }
});

for (const property of ["hash", "length", "missing"]) test(`artist admission refuses ${property} drift before staging or creating a Run`, async () => {
  const project = await imageFixture();
  const runId = randomUUID();
  const accepted = project.shots[0].stillDirection.inputs[0];
  const filename = path.join(process.env.COMFY_OUTPUT_DIR, accepted.ref.filename);
  if (property === "missing") await fs.unlink(filename);
  else if (property === "hash") await fs.writeFile(filename, Buffer.alloc(accepted.byteLength, 120));
  else {
    accepted.byteLength++;
    project.castDescriptors.c1.sourceArtifact.byteLength++;
    const content = { ...project.shots[0].stillDirection }; delete content.revision; delete content.acceptedAt;
    project.shots[0].stillDirection.revision = stableJsonSha256(content);
  }
  let staged = 0;
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id },
    dependencies(project, runId, { stageInput: async () => { staged++; throw Error("must not stage"); } })), error => error.code === "source-conflict");
  assert.equal(staged, 0);
  assert.equal(getJob(runId), null);
});

test("artist admission refuses source edits during compilation and staging while allowing unrelated motion edits", async () => {
  for (const phase of ["compile", "stage", "unrelated"]) {
    const project = await imageFixture();
    const runId = randomUUID();
    const { stageWorkflowPackageRunInput } = await import("@/lib/projects/workflow-package-run-inputs");
    const deps = dependencies(project, runId, {
      compile: async request => {
        const compiled = await compileWorkflowPackage(request);
        if (phase === "compile") project.shots[0].seed++;
        if (phase === "unrelated") project.shots[0].motionPrompt = "New movement";
        return compiled;
      },
      stageInput: async request => {
        const staged = await stageWorkflowPackageRunInput(request);
        if (phase === "stage") project.shots[0].seed++;
        return staged;
      },
    });
    const action = admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id }, deps);
    if (phase === "unrelated") assert.equal((await action).runId, runId);
    else {
      await assert.rejects(action, error => error.code === "source-conflict");
      assert.equal(getJob(runId), null);
      const leftovers = await fs.readdir(path.join(process.env.COMFY_INPUT_DIR, "zerobandwidth-runs", runId)).catch(() => []);
      assert.deepEqual(leftovers, []);
    }
  }
});

test("artist admission claim conflict settles the durable Run and never activates it", async () => {
  const project = fixture(`artist-${randomUUID()}`);
  const runId = randomUUID();
  let activated = 0;
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: project.shots[0].id }, dependencies(project, runId, {
    claimShot: async () => ({ outcome: "diverged", shot: project.shots[0] }),
    failShot: async () => ({ outcome: "stale", shot: project.shots[0] }),
    activate: () => { activated++; return null; },
  })), error => error.code === "source-conflict");
  assert.equal(activated, 0);
  assert.equal(getJob(runId).status, "failed");
});
