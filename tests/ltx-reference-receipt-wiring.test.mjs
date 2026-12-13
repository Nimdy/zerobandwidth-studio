import { after, test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { promptCandidateAcceptanceInput } from "@/lib/projects/prompt-authorship";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-ltx-receipt-wiring-"));
const projectDataDir = path.join(tmp, "project-data");
const comfyInputDir = path.join(tmp, "comfy-input");
const comfyOutputDir = path.join(tmp, "comfy-output");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;
process.env.COMFY_INPUT_DIR = comfyInputDir;
process.env.COMFY_OUTPUT_DIR = comfyOutputDir;

const sqlite = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
const { issueLtxI2vPromptCandidate, acceptPromptCandidate } = await import("@/lib/projects/prompt-candidate-server");
const { getProject } = await import("@/lib/projects/store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { ltxReferenceSnapshotDivergence } = await import("@/lib/projects/ltx-reference-snapshot");

const source = (relativePath) =>
  fs.readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("the guarded lifecycle orders receipt evidence before each irreversible boundary", async () => {
  const [
    jobSource,
    stageSource,
    approveSource,
    clipReviewSource,
    gpuStoreSource,
    receiptSource,
  ] = await Promise.all([
    source("lib/projects/render-job-server.ts"),
    source("lib/projects/render-stage-server.ts"),
    source("app/api/projects/[projectId]/shots/[shotId]/approve/route.ts"),
    source("lib/projects/shot-clip-review-server.ts"),
    source("lib/projects/gpu-job-store.ts"),
    source("lib/receipts/ltx-reference.ts"),
  ]);

  const enqueue = sectionFrom(jobSource, "export async function enqueueRenderStageJob", {
    label: "enqueueRenderStageJob",
  });
  assert.match(enqueue, /referencePrompt = referenceLane \? resolvedLtxMotionPrompt\(shot\) : null/);
  assert.match(enqueue, /prompt: referencePrompt!/);
  assert.match(enqueue, /shot\.motionPrompt\?\.trim\(\)[\s\S]+promptAuthorship: shot\.promptAuthorship/);
  /*
   * ORDERED, and each anchor must EXIST. These were `indexOf(a) < indexOf(b)`,
   * which is satisfied by DELETING a: indexOf returns -1 and -1 < n is true. So
   * removing any step in this receipt chain made the ordering assertion pass
   * more easily than leaving it in. Six of the eleven pairs in this file had
   * that shape.
   */
  assertOrdered(enqueue, [
    // Two arguments since 2026-08-23, when the reground path was removed from
    // handoff-server. The anchor still said `(project, shot, referencePrompt!)`
    // and the old `indexOf(a) < indexOf(b)` form kept PASSING on -1, so a real
    // signature change went unnoticed by the test written to notice it.
    "prepareJourneyReference(project, shot)",
    "identifyLocalArtifact",
    "promoteToInput",
    "createLtxReferenceJobSnapshot",
    "createRenderStageJob",
    "const reset = beginStage",
    "ensureGpuJobWorker()",
  ], { label: "enqueue receipt chain" });
  assert.match(enqueue, /referenceSourceRef = referenceOnly \? shot\.ingredientsReferenceSheet!\.ref : journey\s*\? inputImageNameToRef\(journey\.refName\)\s*: shot\.keyframe!/);
  assert.match(enqueue, /journey = referenceOnly \? null : await prepareJourneyReference\(project, shot\)/);
  assert.match(enqueue, /identifyLocalArtifact\(referenceSourceRef\)/);
  assert.match(enqueue, /promoteToInput\(\s*referenceSourceRef,/);

  const admission = sectionFrom(gpuStoreSource, "export function createRenderStageJob", {
    until: "function exactLtxReferenceAdmissionTransition",
    label: "createRenderStageJob",
  });
  assertOrdered(admission, [
    "rowToJob",
    "startLtxReferenceGenerationReceipt",
    "return admitted",
  ], { label: "admission receipt order" });
  assert.match(admission, /receipt initialization is store-owned/);
  const initializeReceipt = receiptSource.slice(
    receiptSource.indexOf("export function startLtxReferenceGenerationReceipt"),
    receiptSource.indexOf("recordLtxReferenceInputIntegrityFailure"),
  );
  assert.match(initializeReceipt, /persistedPayload\.referenceSnapshot/);
  assert.match(
    initializeReceipt,
    /SELECT kind, job_class, status, project_id, shot_id, stage, payload_json/,
  );
  assert.match(
    initializeReceipt,
    /stableJsonSha256\(job\.payload\)[\s\S]+stableJsonSha256\(persistedPayload\)/,
  );
  assert.doesNotMatch(initializeReceipt, /input\.snapshot/);

  const compile = stageSource.slice(stageSource.indexOf('if (input.lane === "ltx-template-reference")'));
  assert.ok(compile.indexOf("recordLtxReferencePreparation") < compile.indexOf('prepareEngine("ltx"'));
  assert.ok(compile.indexOf("recordLtxReferencePreparation") < compile.indexOf("queueTemplatePrompt"));
  const firstModelVerification = compile.indexOf(
    "assertWorkflowModelDependenciesCurrent",
  );
  const finalModelVerification = compile.lastIndexOf(
    "assertWorkflowModelDependenciesCurrent",
  );
  assert.ok(
    compile.indexOf("recordLtxReferencePreparation") < firstModelVerification,
  );
  /*
   * The PREPARE BOUNDARY is matched by call, not by argument list. This pinned
   * `prepareEngine("ltx", false)` verbatim and broke the day a third argument
   * was added -- reporting a receipt-ordering violation when the ordering had
   * not moved at all, because `indexOf` returned -1 and -1 sorts before
   * everything. Line 104 above already matched the robust prefix, so the same
   * test carried two matchers for one thing and only one of them was right.
   */
  const prepareBoundary = compile.indexOf('prepareEngine("ltx"');
  assert.ok(prepareBoundary > 0, "the LTX prepare boundary must still be findable");
  assert.ok(firstModelVerification < prepareBoundary);
  assert.ok(prepareBoundary < finalModelVerification);
  assert.ok(finalModelVerification < compile.lastIndexOf("onTemplateSubmitting("));
  assert.match(
    compile,
    /beforeSubmit: async \(\) => \{[\s\S]+assertWorkflowModelDependenciesCurrent[\s\S]+onTemplateSubmitting\(submissionModelVerification\)/,
  );
  assert.match(compile, /inputImage: referenceInputRef/);
  assert.match(compile, /referenceInputRef = snapshot\.frozenKeyframe/);
  assert.match(
    compile,
    /recordLtxReferencePreparation\(\{\s*runId: trackingPromptId,\s*snapshot,/,
  );
  assert.ok(
    compile.indexOf("ltxReferenceSnapshotDivergence")
      < compile.indexOf("referenceInputRef = snapshot.frozenKeyframe"),
  );
  // Every bound value comes from the ADMITTED SNAPSHOT, never live shot state.
  // The prompt states its precedence explicitly: a sheet lane submits the
  // composed two-part prompt frozen at admission, and any other lane submits the
  // authored one. Asserted as the exact required expression rather than as the
  // absence of something, because the defect this replaces was code that read
  // half a planner's answer — a shape no "must not contain" check would catch.
  assert.match(compile, /prompt: snapshot\.composedPrompt \?\? snapshot\.rawPrompt/);
  // The sheet's BYTES reach the receipt, not just its filename. The filename is
  // deterministic and reused, so every Ingredients Run overwrites the previous
  // one's sheet — without this, no receipt can say which panels a past take used.
  assert.match(compile, /composedReferenceSheet = await composeReferenceSheet\(/);
  assert.match(compile, /referenceSheet: \{\s*sha256: composedReferenceSheet\.sha256/);
  assert.match(compile, /panels: composedReferenceSheet\.panels/);
  assert.match(compile, /buildSheetPanels\(/);
  assert.match(compile, /seed: snapshot\.seed/);
  assert.match(compile, /outputPrefix: snapshot\.outputPrefix/);
  assert.match(compile, /await input\.assertCanSubmit\(\)/);
  assert.ok(compile.indexOf("input.onQueued?.(promptId)") < compile.indexOf("input.onTemplateAccepted(promptId)"));
  assert.match(
    compile,
    /recordRenderWorkflow\([\s\S]+?catch \(error\) \{\s+telemetryDeadLetter\("render-stage-server\.recordRenderWorkflow\.reference"/,
  );

  const settle = jobSource.slice(
    jobSource.indexOf("async function settleReferenceRender"),
    jobSource.indexOf("function workerGeneration"),
  );
  assert.match(
    settle,
    /readLtxReferenceSettlementCheckpoint\(job\.id, promptId, snapshot\)/,
  );
  assert.ok(settle.indexOf("recordExecutedRenderWorkflow") < settle.indexOf("recordLtxReferenceExecutedGraph"));
  assert.doesNotMatch(settle, /getSubmittedRenderWorkflow/);
  assert.doesNotMatch(settle, /readWorkflowCatalogSource/);
  assert.match(settle, /acceptedWorkflow: checkpoint\.acceptedGraph/);
  assert.match(settle, /\.\.\.\(candidate \? \{ durableCandidate: candidate\.graph \} : \{\}\)/);
  assert.match(settle, /verifyAcceptedLtxI2vHistoryParity/);
  assert.match(
    settle,
    /recordExecutedRenderWorkflow\([\s\S]+?catch \(error\) \{\s+telemetryDeadLetter\("render-job-server\.recordExecutedRenderWorkflow\.reference"/,
  );
  assert.ok(settle.indexOf("recordLtxReferenceExecutionFailure") > 0);
  assert.ok(settle.indexOf("recordLtxReferenceOutputFailure") > 0);
  const freshSettlement = settle.slice(settle.indexOf("let settlementOutput"));
  assert.ok(
    freshSettlement.indexOf("recordLtxReferenceOutput")
      < freshSettlement.indexOf("adoptVerifiedLtxReferenceClip"),
  );
  assert.match(settle, /recordLtxReferenceOutput\(\{[\s\S]+?output: pollResult\.output/);
  assert.match(settle, /executed-graph receipt evidence could not be persisted[\s\S]+?failReferenceRender/);
  assert.match(settle, /exact artifact receipt could not be persisted[\s\S]+?failReferenceRender/);
  assert.match(settle, /Output-failure receipt evidence could not be persisted[\s\S]+?failReferenceRender/);
  assert.match(settle, /expectedSnapshot/);

  const worker = jobSource.slice(
    jobSource.indexOf("async function runGpuJob"),
    jobSource.indexOf("async function releaseStoppedShot"),
  );
  /*
   * The production poll must carry the lost-prompt hook the settlement hands
   * it, or a prompt ComfyUI lost is held forever again (2026-09-26). No
   * behavioural test at this level can see which closure runGpuJob builds;
   * tests/ltx-reference-settlement-replay.test.mjs proves what the hook does.
   */
  assert.match(
    worker,
    /driveReferenceSettlement\([\s\S]+?\(hooks\) => pollPromptToTerminal\([\s\S]+?acceptedAbsence: hooks\.acceptedAbsence/,
  );
  assert.match(
    worker,
    /persistAcceptedReferenceSubmission\(job, actualPromptId, strictFence\)[\s\S]+?pollPromptToTerminal/,
  );
  assert.match(
    worker,
    /onTemplateSubmitting: \(modelVerification\)[\s\S]+persistSubmittingReferenceParity\([\s\S]+?job,[\s\S]+?modelVerification,[\s\S]+?strictFence,[\s\S]+?\)/,
  );
  assert.match(
    worker,
    /if \(latest\?\.promptId\)[\s\S]+?submissionReceiptPending[\s\S]+?return/,
  );
  assert.match(
    worker,
    /recovery === "ambiguous"[\s\S]+?preserveUnknownReferenceSubmissionProbe\([\s\S]+?return/,
  );
  assert.doesNotMatch(
    worker,
    /recovery === "ambiguous"\) \{\s*throw/,
  );
  assert.match(
    worker,
    /isComfyPromptSubmissionAmbiguousError\(error\)[\s\S]+?preserveAmbiguousReferenceSubmission\([\s\S]+?return/,
  );

  assert.match(approveSource, /await approveShotClip\(\{ projectId, shotId, expectedTake, note \}\)/);
  assert.match(approveSource, /error instanceof ShotClipReviewError[\s\S]+?status: error\.status/);
  const approve = sectionFrom(clipReviewSource, "export async function approveShotClip", {
    until: "export async function saveShotClipReview", label: "shared Advanced/Director clip approval",
  });
  assertOrdered(approve, ["await recordVerdict", "await commitShotApproval"], { label: "clip verdict before approval CAS" });
  const verdict = sectionFrom(clipReviewSource, "async function recordVerdict", {
    until: "function newerManualReview", label: "shared immutable clip verdict",
  });
  assert.match(verdict, /if \(!shot\.clipRunId\)/);
  assert.match(verdict, /await recordLtxReferenceHumanVerdict/);
  assert.match(verdict, /output: shot\.clip/);
  assert.match(
    approve,
    /commitShotApproval\([\s\S]+?shot\.clip[\s\S]+?shot\.clipRunId \?\? null/,
  );
  assert.match(approve, /approval\.outcome === "stale"[\s\S]+?ShotClipReviewError\([^;]+409\)/);
  assert.doesNotMatch(approveSource, /updateShot\(/);
  assert.doesNotMatch(approve, /updateShot\(/);

  const [restoreTakeSource, batchSource, storeSource] = await Promise.all([
    source("app/api/projects/[projectId]/shots/[shotId]/restore-take/route.ts"),
    source("lib/projects/render-batch-server.ts"),
    source("lib/projects/store.ts"),
  ]);
  assert.match(restoreTakeSource, /restoreShotTake\(projectId, shotId, body\.createdAt\)/);
  assert.match(storeSource, /clipRunId: shot\.clipRunId \?\? null/);
  assert.match(storeSource, /activeClipPatch\(take\.clip, take\.clipRunId\)/);
  assert.match(batchSource, /const originalClipRunId = artifact\.clipRunId/);
  assert.match(batchSource, /activeClipPatch\(originalClip, originalClipRunId\)/);
  assert.match(storeSource, /originalClipRunId = shot\.clipRunId \?\? null/);
  assert.match(
    storeSource,
    /activeClipPatch\(shot\.originalClip, shot\.originalClipRunId\)/,
  );
});

test("receipt initialization failure atomically rolls back the Run before resetting the shot or starting a worker", async () => {
  const shot = {
    ...mkShot({
      id: "shot-1",
      status: "completed",
      stage: "keyframe_ready",
      keyframe: ref("keyframe.png", "keyframes"),
      durationSeconds: 5.04,
    }),
    motionEngine: "ltx",
    width: 960,
    height: 544,
    fps: 24,
    prompt: "Raw intent that must survive exactly.",
  };
  const project = mkProject([shot], {
    id: "receipt-start-failure",
    slug: "receipt-start-failure",
    renderQuality: "draft",
  });
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
  await fs.mkdir(path.join(comfyOutputDir, "keyframes"), { recursive: true });
  await fs.writeFile(
    path.join(comfyOutputDir, "keyframes", "keyframe.png"),
    "enqueue-time keyframe bytes",
  );

  sqlite.cockpitDb().exec(`
    CREATE TRIGGER force_receipt_start_failure
    BEFORE INSERT ON generation_receipt_events
    BEGIN
      SELECT RAISE(ABORT, 'forced receipt initialization failure');
    END;
  `);
  await assert.rejects(
    enqueueRenderStageJob({
      projectId: project.id,
      shotId: shot.id,
      stage: "clip",
    }),
    /Could not initialize.*Generation Receipt/i,
  );
  sqlite.cockpitDb().exec("DROP TRIGGER force_receipt_start_failure");

  const failed = sqlite.cockpitDb()
    .prepare(
      `SELECT id, status, last_error, finished_at
       FROM cockpit_jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(project.id);
  assert.equal(failed, undefined);
  assert.equal(
    sqlite.cockpitDb()
      .prepare("SELECT COUNT(*) AS count FROM generation_receipt_events")
      .get().count,
    0,
  );
  const frozenInputs = await fs.readdir(comfyInputDir).catch(() => []);
  assert.deepEqual(
    frozenInputs.filter((name) => name.startsWith("ltx_reference_")),
    [],
  );

  const stored = JSON.parse(await fs.readFile(path.join(projectDataDir, "db.json"), "utf8"));
  assert.equal(stored.projects[0].shots[0].status, "completed");
  assert.equal(stored.projects[0].shots[0].stage, "keyframe_ready");
  assert.equal(stored.projects[0].shots[0].promptId, null);
});

const motionFields = {
  initialFraming: { mode: "source-owned" },
  action: { mode: "text", text: "The man lowers into a balanced crouch and raises one hand short of the crystal." },
  interaction: { mode: "not-applicable" },
  performance: { mode: "not-applicable" },
  camera: { mode: "text", text: "The view pulls back gently, keeping both subjects and the crystal visible." },
  audio: { mode: "not-applicable" },
  atmosphere: { mode: "source-owned" },
};

async function acceptedMotionFixture(suffix) {
  const content = { version: 1, exactInstruction: "The unchanged reviewed opening image instruction.", inputs: [],
    treatment: { mode: "custom", text: "Preserve the reviewed appearance." }, compositionText: "Two subjects beside a floor-bound crystal.", subjectText: "" };
  const shot = { ...mkShot({ id: `guided-motion-shot-${suffix}`, keyframe: ref(`guided-motion-${suffix}.png`, "keyframes"),
    status: "completed", stage: "keyframe_ready", durationSeconds: 12 }),
    prompt: content.exactInstruction, motionPrompt: "The previous motion instruction.",
    motionEngine: "ltx", ltxPackageId: "ltx25-i2v-two-stage",
    stillDirection: { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-10-20T00:00:00.000Z" },
    createdAt: "2026-10-20T00:00:00.000Z", updatedAt: "2026-10-20T00:00:00.000Z" };
  const project = mkProject([shot], { id: `guided-motion-project-${suffix}`, slug: `guided-motion-project-${suffix}` });
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(path.join(projectDataDir, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  await fs.mkdir(path.join(comfyOutputDir, "keyframes"), { recursive: true });
  await fs.writeFile(path.join(comfyOutputDir, "keyframes", shot.keyframe.filename), "immutable guided-motion opening bytes");
  const issued = await issueLtxI2vPromptCandidate(project.id, shot.id, { fields: motionFields });
  assert.equal(issued.outcome, "issued");
  const accepted = await acceptPromptCandidate(project.id, shot.id, promptCandidateAcceptanceInput(issued.candidate));
  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.shot.prompt, shot.prompt);
  assert.deepEqual(accepted.shot.stillDirection, shot.stillDirection);
  assert.equal(accepted.shot.motionPrompt, issued.candidate.exactPrompt);
  return { project: await getProject(project.id), shot: accepted.shot, candidate: issued.candidate };
}

test("actual LTX admission preserves accepted Guided motion authorship through the Shot claim and receipt", async () => {
  const { project, shot, candidate } = await acceptedMotionFixture("unchanged");
  const result = await enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference" },
    { startGpuWorker() {} });
  try {
    const job = jobs.getJob(result.jobId);
    assert.equal(job.status, "queued");
    const snapshot = job.payload.referenceSnapshot;
    const authorship = snapshot.intent.runEvidence.promptAuthorship;
    assert.equal(authorship.kind, "guided");
    assert.equal(authorship.state, "accepted-unmodified");
    assert.deepEqual(authorship.acceptance, shot.promptAuthorship);
    assert.deepEqual(authorship.candidate, candidate);
    assert.equal(snapshot.rawPrompt, candidate.exactPrompt);
    assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, shot), []);
    const receipt = readGenerationReceipt(job.id);
    assert.equal(receipt.status, "available");
    assert.deepEqual(receipt.links.intent.latestEvent.payload.runEvidence.promptAuthorship, authorship);
    const current = (await getProject(project.id)).shots[0];
    assert.equal(current.promptId, job.id);
    assert.equal(current.prompt, shot.prompt);
    assert.deepEqual(current.stillDirection, shot.stillDirection);
    assert.deepEqual(current.promptAuthorship, shot.promptAuthorship);
  } finally {
    jobs.updateJob(result.jobId, { status: "stopped", finishedAt: new Date().toISOString() });
  }
});

test("actual LTX admission refuses a different Guided acceptance pointer even when motion bytes stay identical", async () => {
  const { project, shot } = await acceptedMotionFixture("pointer-drift");
  const replacement = await issueLtxI2vPromptCandidate(project.id, shot.id, { fields: motionFields });
  assert.equal(replacement.outcome, "issued");
  assert.notEqual(replacement.candidate.id, shot.promptAuthorship.candidateId);
  assert.equal(replacement.candidate.exactPrompt, shot.motionPrompt);
  let jobId;
  let changed;
  await assert.rejects(enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference" }, {
    startGpuWorker() { assert.fail("A stale Guided pointer must not start a worker"); },
    async beforePersistShotClaim(identity) {
      jobId = identity.jobId;
      changed = await acceptPromptCandidate(project.id, shot.id, promptCandidateAcceptanceInput(replacement.candidate));
      assert.equal(changed.outcome, "accepted");
    },
  }), error => {
    assert.equal(error.status, 409);
    assert.match(error.message, /shot changed while the render was being admitted/i);
    return true;
  });
  assert.ok(jobId);
  const failed = jobs.getJob(jobId);
  assert.equal(failed.status, "failed");
  const current = (await getProject(project.id)).shots[0];
  assert.equal(current.promptId, null);
  assert.equal(current.motionPrompt, shot.motionPrompt);
  assert.equal(current.prompt, shot.prompt);
  assert.deepEqual(current.stillDirection, shot.stillDirection);
  assert.equal(current.promptAuthorship.candidateId, replacement.candidate.id);
  assert.deepEqual(ltxReferenceSnapshotDivergence(failed.payload.referenceSnapshot, project, current), ["prompt authorship"]);
});
