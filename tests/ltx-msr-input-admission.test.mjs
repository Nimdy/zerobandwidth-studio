import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { enqueueRenderStageJob } from "@/lib/projects/render-job-server";
import { queueRenderStage } from "@/lib/projects/render-stage-server";
import { getJob, updateJob } from "@/lib/projects/gpu-job-store";
import { getProject } from "@/lib/projects/store";
import { assertLtxReferenceArtifactIdentity, prepareLtxMsrReferenceNames, freezeLtxMsrInputs } from "@/lib/projects/ltx-reference-source-server";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { buildLtxReference } from "@/lib/comfy/ltx-reference-lane";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import * as receipts from "@/lib/receipts/ltx-reference";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { createServerOwnedLtxReferenceChaosIntent } from "@/lib/projects/run-evidence";

async function prepare(job, persist = true) {
  const snapshot = job.payload.referenceSnapshot;
  const source = await readWorkflowCatalogSource("ltx25-msr-two-stage");
  const dims = ltxClipDims(snapshot.timeline.width, snapshot.timeline.height, snapshot.timeline.targetPixels);
  const compilation = buildLtxReference(source.parsed, source.rawSha256, {
    prompt: snapshot.rawPrompt, negativePrompt: snapshot.negativePrompt,
    referenceImageName: snapshot.frozenKeyframe.filename, msrReferenceNames: snapshot.msrReferenceNames,
    seed: snapshot.seed, outputPrefix: snapshot.outputPrefix,
  }, { ...dims, fps: snapshot.timeline.fps, durationSeconds: snapshot.timeline.requestedDurationSeconds }, snapshot.craft ?? {}, source.manifest.id);
  if (persist) await receipts.recordLtxReferencePreparation({ runId: job.id, snapshot, source, compilation, inputImage: snapshot.frozenKeyframe });
  return { source, compilation };
}

const digest = bytes => ({ sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: Buffer.byteLength(bytes) });
const inputFile = ref => path.join(process.env.COMFY_INPUT_DIR, ref.subfolder, ref.filename);
const outputFile = ref => path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename);
const sourceArtifact = (ref, bytes) => ({ ref, artifactId: `sha256:${digest(bytes).sha256}`,
  artifactSha256: digest(bytes).sha256, byteLength: Buffer.byteLength(bytes), provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-07T12:00:00.000Z" });
async function fixture(id = "msr-admission") {
  const refs = [ref(`${id}-one.png`, "cast"), ref(`${id}-two.JPG`, "cast")];
  const shot = { ...mkShot({ keyframe: ref(`${id}-opening.png`, "cast"), width: 1920, height: 1088,
    castMemberIds: ["two", "one"], status: "completed", stage: "keyframe_ready" }),
    ltxPackageId: "ltx25-msr-two-stage", motionEngine: "ltx" };
  const project = mkProject([shot], { id, slug: id, castPolicy: "ensemble", castDescriptors: {
    one: { id: "one", name: "One", description: "Blue wisp", image: refs[0] },
    two: { id: "two", name: "Two", description: "Gold wisp", sourceArtifact: sourceArtifact(refs[1], "gold subject bytes") },
  } });
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, "cast"), { recursive: true });
  await fs.writeFile(outputFile(refs[0]), "blue subject bytes");
  await fs.writeFile(outputFile(refs[1]), "gold subject bytes");
  await fs.writeFile(outputFile(shot.keyframe), "opening bytes");
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return { project, shot, refs };
}
const admit = (project, overrides = {}) => enqueueRenderStageJob({ projectId: project.id, shotId: project.shots[0].id, stage: "clip" }, { startGpuWorker() {}, ...overrides });

test("real MSR admission freezes subject bytes in cast-slot order before the Run exists", async () => {
  const { project, refs } = await fixture();
  const response = await admit(project);
  const snapshot = getJob(response.jobId).payload.referenceSnapshot;
  assert.equal(snapshot.msrInputs?.version, 1, "admission must freeze a versioned MSR input contract");
  assert.deepEqual(snapshot.msrInputs.subjects.map(s => [s.slot, s.characterId, s.source]), [
    ["msrReference1", "two", refs[1]], ["msrReference2", "one", refs[0]],
  ]);
  for (const [i, bytes] of ["gold subject bytes", "blue subject bytes"].entries()) {
    const subject = snapshot.msrInputs.subjects[i];
    assert.deepEqual(subject.identity, digest(bytes));
    assert.equal(await fs.readFile(inputFile(subject.frozen), "utf8"), bytes);
    assert.ok(subject.frozen.filename.includes(response.jobId), "each frozen file belongs to this Run");
    assert.equal(snapshot.msrReferenceNames[i], subject.frozen.filename);
  }
  assert.deepEqual(snapshot.intent.runEvidence.currentInputs.msrInputs, snapshot.msrInputs);
});

test("preparation records both exact subject inputs beside the opening frame", async () => {
  const { project } = await fixture("msr-receipt");
  const response = await admit(project);
  const job = getJob(response.jobId);
  await prepare(job);
  const artifact = readGenerationReceipt(job.id).links["input-artifact"].latestEvent.payload;
  assert.ok(artifact.msrInputs, "the receipt must evidence the subject bytes, not only their names");
  assert.deepEqual(artifact.msrInputs, job.payload.referenceSnapshot.msrInputs);
});

test("two admissions isolate the same Shot's subjects and execution ignores later source changes", async () => {
  let { project, refs } = await fixture("msr-repeat");
  const first = getJob((await admit(project)).jobId);
  updateJob(first.id, { status: "stopped", finishedAt: new Date().toISOString() });
  ({ project, refs } = await fixture("msr-repeat"));
  await fs.writeFile(outputFile(refs[1]), "new gold subject bytes");
  project.castDescriptors.two.sourceArtifact = sourceArtifact(refs[1], "new gold subject bytes");
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const second = getJob((await admit(project)).jobId);
  const [a, b] = [first, second].map(job => job.payload.referenceSnapshot);
  assert.notEqual(a.msrInputs.subjects[0].frozen.filename, b.msrInputs.subjects[0].frozen.filename);
  assert.equal(await fs.readFile(inputFile(a.msrInputs.subjects[0].frozen), "utf8"), "gold subject bytes");
  assert.equal(await fs.readFile(inputFile(b.msrInputs.subjects[0].frozen), "utf8"), "new gold subject bytes");
  await fs.unlink(outputFile(refs[1]));
  project.castDescriptors = {};
  await assert.doesNotReject(async () => {
    assert.deepEqual(await prepareLtxMsrReferenceNames(a, project, project.shots[0]), a.msrReferenceNames);
    assert.deepEqual(await prepareLtxMsrReferenceNames(b, project, project.shots[0]), b.msrReferenceNames);
  }, "retry must consume each Run's frozen bytes after the mutable source disappears");
});

test("each frozen subject is reverified on the opening-frame recovery boundary and before preparation", async () => {
  const { project } = await fixture("msr-corrupt");
  const job = getJob((await admit(project)).jobId);
  const snapshot = job.payload.referenceSnapshot;
  for (const subject of snapshot.msrInputs.subjects) {
    const file = inputFile(subject.frozen), bytes = await fs.readFile(file);
    await fs.writeFile(file, "corrupt");
    await assert.rejects(assertLtxReferenceArtifactIdentity(snapshot, snapshot.frozenKeyframe, "Opening frame"), error =>
      error.name === "LtxReferenceArtifactIntegrityError" && error.message.includes(subject.slot));
    await assert.rejects(prepareLtxMsrReferenceNames(snapshot, project, project.shots[0]), /frozen MSR subject/);
    await assert.rejects(prepare(job), /frozen MSR subject/);
    await fs.writeFile(file, bytes);
  }
  await assertLtxReferenceArtifactIdentity(snapshot, snapshot.frozenKeyframe, "Opening frame");
  await prepare(job);
  for (const index of [0, 1]) {
    const wrongLength = structuredClone(snapshot);
    wrongLength.msrInputs.subjects[index].identity.byteLength += 1;
    await assert.rejects(assertLtxReferenceArtifactIdentity(wrongLength, snapshot.frozenKeyframe, "Opening frame"), /frozen MSR subject/);
  }
});

test("failed MSR admission cleans only its own files and an exclusive-create collision preserves existing inputs", async () => {
  const { project, shot, refs } = await fixture("msr-cleanup");
  const runId = "ac442790-fbea-43d4-804d-37ebea93a4b2";
  const frozen = await freezeLtxMsrInputs(runId, project, shot);
  await assert.rejects(freezeLtxMsrInputs(runId, project, shot), /EEXIST/);
  for (const subject of frozen.subjects) assert.ok(await fs.readFile(inputFile(subject.frozen)));
  const before = (await fs.readdir(process.env.COMFY_INPUT_DIR)).sort();
  // Cast order is two then one: failure reading one must clean the first copy.
  await fs.unlink(outputFile(refs[0]));
  await assert.rejects(admit(project), /could not be frozen/);
  assert.deepEqual((await fs.readdir(process.env.COMFY_INPUT_DIR)).sort(), before);
  assert.equal((await getProject(project.id)).shots[0].promptId, null);
  await fs.writeFile(outputFile(refs[0]), "blue subject bytes");
  await assert.rejects(admit(project, { createLtxReferenceRunEvidence() { throw new Error("intent fails after both copies"); } }), /intent fails/);
  assert.deepEqual((await fs.readdir(process.env.COMFY_INPUT_DIR)).sort(), before);
});

test("independent settlement rejects missing, swapped, or changed subject evidence", async () => {
  for (const variant of ["valid", "missing", "swapped", "identity", "source", "frozen"]) {
    const { project } = await fixture(`msr-settlement-${variant}`);
    const job = getJob((await admit(project)).jobId), snapshot = job.payload.referenceSnapshot;
    const { source, compilation } = await prepare(job, false);
    const recorded = structuredClone(snapshot.msrInputs);
    if (variant === "swapped") recorded.subjects.reverse();
    if (variant === "identity") recorded.subjects[1].identity.sha256 = "a".repeat(64);
    if (variant === "source") recorded.subjects[1].source.filename = "stranger.png";
    if (variant === "frozen") recorded.subjects[1].frozen.filename = "stranger.png";
    const append = (eventKey, link, state, payload) => appendGenerationReceiptEvidence({ runId: job.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH, eventKey, link, state, payload });
    append("workflow-package:prepared", "workflow-package", "present", { contractVersion: 1,
      packageId: source.manifest.id, revisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
      rawSourceSha256: source.rawSha256, sourceGraphSha256: source.structuralSha256, format: source.format,
      operationalStatus: source.manifest.operationalStatus, artifactRole: source.manifest.artifactRole,
      provenanceClass: source.manifest.provenanceClass, sourceProvenance: source.manifest.sourceProvenance,
      modelManifest: source.modelManifest });
    append("declared-bindings:prepared", "declared-bindings", "present", { contractVersion: 1, slots: compilation.receipt.slots });
    append("submitted-graph:candidate-prepared", "submitted-graph", "not-run", {
      reason: "CPU fixture", candidateGraphSha256: compilation.receipt.submittedGraphSha256, candidateGraph: compilation.workflow });
    append("input-artifact:prepared", "input-artifact", "present", { contractVersion: 1,
      artifactId: `sha256:${snapshot.sourceKeyframeIdentity.sha256}`, ...snapshot.sourceKeyframeIdentity,
      mediaKind: "image", locator: snapshot.frozenKeyframe, ...(variant === "missing" ? {} : { msrInputs: recorded }) });
    receipts.recordLtxReferenceSubmittedGraph({ runId: job.id, promptId: job.id, workflow: compilation.workflow,
      modelVerification: { manifestSha256: source.modelManifest.manifestSha256, verifiedAt: new Date().toISOString(),
        artifacts: source.modelManifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })) } });
    const checkpoint = () => receipts.readLtxReferenceSettlementCheckpoint(job.id, job.id, snapshot);
    if (variant === "valid") assert.equal(checkpoint().acceptedGraphSha256, compilation.receipt.submittedGraphSha256);
    else assert.throws(checkpoint, /MSR subject.*admitted intent/, variant);
  }
});

test("the real render stage compiles Run-owned subject bindings after source files disappear", async t => {
  const { project, refs } = await fixture("msr-stage");
  const job = getJob((await admit(project)).jobId), snapshot = job.payload.referenceSnapshot;
  for (const ref of refs) await fs.unlink(outputFile(ref));
  const stop = new Error("CPU fixture stops after actual compilation, before model preparation");
  let candidate = null;
  t.mock.method(globalThis, "fetch", () => assert.fail("CPU compilation fixture must never contact ComfyUI"));
  await assert.rejects(queueRenderStage({
    projectId: project.id, shotId: project.shots[0].id, stage: "clip", lane: "ltx-template-reference",
    trackingPromptId: job.id, referenceSnapshot: snapshot, assertLive() {}, assertCanSubmit() {},
    onTemplatePrepared(value) { candidate = value; throw stop; },
    onTemplateSubmitting() { assert.fail("must stop before GPU boundary"); },
    onTemplateAccepted() { assert.fail("must never submit"); },
  }), error => error === stop);
  assert.ok(candidate, "the mounted worker entry must reach actual MSR compilation");
  assert.equal(candidate.workflow["1142"].inputs.image, snapshot.msrInputs.subjects[0].frozen.filename);
  assert.equal(candidate.workflow["1143"].inputs.image, snapshot.msrInputs.subjects[1].frozen.filename);
});

test("concurrent MSR admission retains only the winning Run's inputs", async () => {
  const { project } = await fixture("msr-concurrent");
  const before = new Set(await fs.readdir(process.env.COMFY_INPUT_DIR));
  const results = await Promise.allSettled([admit(project), admit(project)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected").length, 1);
  const job = getJob(results.find(r => r.status === "fulfilled").value.jobId);
  const snapshot = job.payload.referenceSnapshot;
  const added = (await fs.readdir(process.env.COMFY_INPUT_DIR)).filter(file => !before.has(file)).sort();
  assert.deepEqual(added, [snapshot.frozenKeyframe.filename, ...snapshot.msrReferenceNames].sort());
  await assertLtxReferenceArtifactIdentity(snapshot, snapshot.frozenKeyframe, "Opening frame");
});

test("MSR admission refuses a cast edit that wins while subject bytes are being frozen", async () => {
  for (const variant of ["order", "source", "identity"]) {
    const { project } = await fixture(`msr-cast-race-${variant}`);
    let runId, changed, workerStarts = 0;
    await assert.rejects(admit(project, {
      startGpuWorker() { workerStarts += 1; },
      async createLtxReferenceRunEvidence(current) {
        runId = current.runId;
        const stored = await getProject(project.id);
        if (variant === "order") stored.shots[0].castMemberIds.reverse();
        if (variant === "source") stored.castDescriptors.two.sourceArtifact.ref.filename = "new-gold.png";
        if (variant === "identity") {
          stored.castDescriptors.recast = { ...stored.castDescriptors.two, id: "recast" };
          stored.shots[0].castMemberIds[0] = "recast";
        }
        changed = structuredClone(stored.shots[0].castMemberIds);
        await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [stored], __itemsMigrated: true }));
        return createServerOwnedLtxReferenceChaosIntent({ current });
      },
    }), error => error.status === 409 && /shot changed/i.test(error.message), variant);
    assert.equal(workerStarts, 0);
    const current = await getProject(project.id);
    assert.deepEqual(current.shots[0].castMemberIds, changed);
    assert.equal(current.shots[0].promptId, null);
    const failed = getJob(runId);
    assert.equal(failed.status, "failed");
    // Once a durable receipt exists, retain its inputs as evidence; only files
    // from attempts that never created a Run are automatically discarded.
    for (const subject of failed.payload.referenceSnapshot.msrInputs.subjects) {
      assert.ok(await fs.readFile(inputFile(subject.frozen)));
    }
  }
});

test("MSR freezing preserves selected Source Artifact authority instead of blessing replaced bytes", async () => {
  for (const variant of ["replaced", "length", "malformed"]) {
    const { project, refs } = await fixture(`msr-source-authority-${variant}`);
    if (variant === "replaced") await fs.writeFile(outputFile(refs[1]), "different character bytes");
    if (variant === "length") project.castDescriptors.two.sourceArtifact.byteLength += 1;
    if (variant === "malformed") delete project.castDescriptors.two.sourceArtifact.artifactSha256;
    await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
    const before = (await fs.readdir(process.env.COMFY_INPUT_DIR)).sort();
    await assert.rejects(admit(project), /Source Artifact/, variant);
    assert.deepEqual((await fs.readdir(process.env.COMFY_INPUT_DIR)).sort(), before);
    assert.equal((await getProject(project.id)).shots[0].promptId, null);
  }
});
