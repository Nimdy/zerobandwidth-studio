import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ltxAdmissionState,
  ltxReferenceSnapshotV3,
  mkProject,
  mkShot,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-reference-settlement-"));
const projectDataDir = path.join(tmp, "project-data");
const inputDir = path.join(tmp, "comfy-input");
const outputDir = path.join(tmp, "comfy-output");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const projectStore = await import("@/lib/projects/store");
const receipts = await import("@/lib/receipts/ltx-reference");
const { appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { readWorkflowCatalogSource } = await import("@/lib/comfy/workflow-catalog");
const { buildLtxReference } = await import("@/lib/comfy/ltx-reference-lane");
const { LTX25_I2V_MODEL_MANIFEST } = await import("@/lib/comfy/ltx25-i2v-package");
const { ltxClipDims } = await import("@/lib/comfy/clip-dims");
const { LTX_LEAN_DEFAULTS } = await import("@/lib/comfy/pipeline-controls");
const { ltx25TakeSeconds } = await import("@/lib/comfy/ltx-timing");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const {
  LtxReferenceArtifactIntegrityError,
} = await import("@/lib/projects/ltx-reference-source-server");
const {
  driveReferenceSettlement,
  persistAcceptedReferenceSubmission,
  settleReferenceRender,
} = await import("@/lib/projects/render-job-server");

const sourceKeyframe = {
  filename: "source.png",
  subfolder: "reference",
  type: "input",
};
const output = {
  filename: "settled.mp4",
  subfolder: "video/settlement-replay",
  type: "output",
};
const sourceBytes = Buffer.from("source bytes");
const sourceKeyframeIdentity = {
  sha256: createHash("sha256").update(sourceBytes).digest("hex"),
  byteLength: sourceBytes.length,
};
const modelVerification = {
  manifestSha256: LTX25_I2V_MODEL_MANIFEST.manifestSha256,
  verifiedAt: "2026-07-13T19:59:59.000Z",
  artifacts: LTX25_I2V_MODEL_MANIFEST.artifacts.map(
    ({ role, locator, byteLength, sha256 }) => ({
      role,
      locator,
      byteLength,
      sha256,
    }),
  ),
};

function snapshot(projectId) {
  return ltxReferenceSnapshotV3({
    projectId,
    shotId: "shot-1",
    prompt: "The subject walks through steady light.",
    seed: 42,
    sourceKeyframe,
    frozenKeyframe: sourceKeyframe,
    sourceKeyframeIdentity,
    admissionState: ltxAdmissionState(),
    outputPrefix: `video/${projectId}/shot-1_ltx_reference`,
    // A 2.5 take. This fixture described a 2.3 one (960x544 / 5.04s), which is
    // why the whole settlement replay stayed green while production rejected
    // every real 2.5 receipt.
    timeline: {
      width: 1536,
      height: 864,
      fps: 24,
      requestedDurationSeconds: 6,
      targetPixels: LTX_LEAN_DEFAULTS.targetPixels,
    },
  });
}

function releaseHeldTestJob(job, fence) {
  const terminal = jobs.updateJobStrict(
    job.id,
    { status: "stopped", finishedAt: new Date().toISOString() },
    fence,
  );
  assert.equal(terminal?.status, "stopped");
}

async function writeOwnedProject(job) {
  const shot = {
    ...mkShot({
      id: job.shotId,
      label: "Shot 1",
      status: "rendering",
      stage: "clip",
      keyframe: sourceKeyframe,
      // Must equal the snapshot timeline: the drift detector compares the live
      // shot against the admitted snapshot field by field, so a 2.3-shaped shot
      // under a 2.5 snapshot reports "diverged" rather than adopting.
      width: 1536,
      height: 864,
      fps: 24,
      durationSeconds: 6,
    }),
    prompt: job.payload.referenceSnapshot.rawPrompt,
    seed: job.payload.referenceSnapshot.seed,
    promptId: job.id,
  };
  const project = mkProject([shot], {
    id: job.projectId,
    slug: job.projectId,
  });
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
  );
}

function appendHistoricalPreManifestPreparation(job, source, compilation) {
  const append = (eventKey, link, state, payload) => appendGenerationReceiptEvidence({
    runId: job.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey,
    link,
    state,
    payload,
  });
  append("workflow-package:prepared", "workflow-package", "present", {
    contractVersion: 1,
    packageId: source.manifest.id,
    revisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
    rawSourceSha256: source.rawSha256,
    sourceGraphSha256: source.structuralSha256,
    format: source.format,
    operationalStatus: source.manifest.operationalStatus,
    artifactRole: source.manifest.artifactRole,
    provenanceClass: source.manifest.provenanceClass,
    sourceProvenance: source.manifest.sourceProvenance,
  });
  append("declared-bindings:prepared", "declared-bindings", "present", {
    contractVersion: 1,
    slots: compilation.receipt.slots,
  });
  append("submitted-graph:candidate-prepared", "submitted-graph", "not-run", {
    reason: "Candidate graph compiled, but ComfyUI has not accepted /prompt.",
    candidateGraphSha256: compilation.receipt.submittedGraphSha256,
    candidateGraph: compilation.workflow,
  });
  append("input-artifact:prepared", "input-artifact", "present", {
    contractVersion: 1,
    artifactId: `sha256:${sourceKeyframeIdentity.sha256}`,
    sha256: sourceKeyframeIdentity.sha256,
    byteLength: sourceKeyframeIdentity.byteLength,
    mediaKind: "image",
    locator: sourceKeyframe,
  });
}

async function prepareRun(
  projectId,
  {
    recordSubmitted = true,
    recordExecuted = true,
    recordOutput = true,
    includeCandidate = true,
    historicalPreManifest = false,
  } = {},
) {
  const referenceSnapshot = snapshot(projectId);
  const job = jobs.createRenderStageJob({
    projectId,
    shotId: "shot-1",
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot,
  });
  await writeOwnedProject(job);
  const identity = {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
  };
  assert.equal(jobs.recordLtxReferenceShotClaim(identity)?.status, "admitting");
  const activated = jobs.activateLtxReferenceJob(identity);
  assert.equal(activated?.status, "queued");

  const source = await readWorkflowCatalogSource("ltx25-i2v");
  const snapshotTimeline = job.payload.referenceSnapshot.timeline;
  // Must mirror expectedReferenceSlots EXACTLY: the receipt reconstructs the
  // geometry from the admitted snapshot, so the fixture has to bind the same
  // values or settlement legitimately refuses it.
  const renderDims = ltxClipDims(
    snapshotTimeline.width,
    snapshotTimeline.height,
    snapshotTimeline.targetPixels ?? LTX_LEAN_DEFAULTS.targetPixels,
  );
  const compilation = buildLtxReference(
    source.parsed,
    source.rawSha256,
    {
      prompt: job.payload.referenceSnapshot.rawPrompt,
      negativePrompt: job.payload.referenceSnapshot.negativePrompt ?? "",
      referenceImageName: `${sourceKeyframe.subfolder}/${sourceKeyframe.filename}`,
      seed: job.payload.referenceSnapshot.seed,
      outputPrefix: job.payload.referenceSnapshot.outputPrefix,
    },
    {
      width: renderDims.width,
      height: renderDims.height,
      fps: snapshotTimeline.fps,
      durationSeconds: ltx25TakeSeconds(snapshotTimeline.requestedDurationSeconds),
    },
  );
  await fs.mkdir(path.join(inputDir, sourceKeyframe.subfolder), { recursive: true });
  await fs.writeFile(
    path.join(inputDir, sourceKeyframe.subfolder, sourceKeyframe.filename),
    sourceBytes,
  );
  if (historicalPreManifest) {
    appendHistoricalPreManifestPreparation(job, source, compilation);
  } else {
    await receipts.recordLtxReferencePreparation({
      runId: job.id,
      snapshot: job.payload.referenceSnapshot,
      source,
      compilation,
      inputImage: sourceKeyframe,
    });
  }
  if (recordSubmitted) {
    receipts.recordLtxReferenceSubmittedGraph({
      runId: job.id,
      promptId: job.id,
      workflow: compilation.workflow,
      ...(historicalPreManifest ? {} : { modelVerification }),
    });
  }
  if (recordExecuted) {
    receipts.recordLtxReferenceExecutedGraph({
      runId: job.id,
      promptId: job.id,
      workflow: compilation.workflow,
      parityEvidence: { status: "verified", ok: true },
    });
  }

  const preparedAt = new Date().toISOString();
  jobs.updateJob(job.id, {
    promptId: job.id,
    result: {
      templateParity: {
        status: "submitted",
        preparedAt,
        receipt: compilation.receipt,
        ...(historicalPreManifest ? {} : { modelVerification }),
      },
      ...(includeCandidate
        ? {
            referenceCandidate: {
              templateId: "ltx-i2v-reference",
              graphSha256: stableJsonSha256(compilation.workflow),
              graph: compilation.workflow,
            },
          }
        : {}),
    },
  });

  let outputArtifact = null;
  if (recordOutput) {
    await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
    await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");
    outputArtifact = await receipts.recordLtxReferenceOutput({
      runId: job.id,
      output,
      durationSeconds: 6.04,
      mediaKind: "video",
    });
  }

  const generation = jobs.bootWorkerGeneration("gpu");
  const claimed = jobs.claimNextGpuJob({
    workerName: "gpu",
    owner: `owner-${projectId}`,
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed?.id, job.id);
  const fence = { workerName: "gpu", owner: `owner-${projectId}`, generation };
  return { job: jobs.getJob(job.id), fence, outputArtifact, compilation };
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("an already-adopted reference Run terminalizes from its receipt when history and the file are gone", async () => {
  const { job, fence } = await prepareRun("settlement-after-adoption");
  let semanticWakeups = 0;
  const adopted = await projectStore.commitVerifiedReferenceClip(
    job.projectId,
    job.shotId,
    job.id,
    output,
    job.payload.referenceSnapshot,
  );
  assert.equal(adopted.outcome, "adopted");
  await fs.rm(path.join(outputDir, output.subfolder, output.filename));

  await settleReferenceRender(
    job,
    job.id,
    { phase: "failed", output: null, error: "History disappeared." },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("history must not be read");
      },
      probeClipSeconds: async () => {
        throw new Error("an adopted artifact must not be re-probed");
      },
      freeIfHeavyResident: async () => undefined,
      wakeSemanticMeasurements: () => {
        semanticWakeups += 1;
      },
    },
  );

  const terminal = jobs.getJob(job.id);
  assert.equal(terminal.status, "succeeded");
  assert.equal(semanticWakeups, 1);
  assert.equal(terminal.lastError, null);
  assert.deepEqual(terminal.result.output, output);
  const receipt = readGenerationReceipt(job.id);
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "executed-graph:terminal").length,
    1,
  );
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "output-artifact:terminal").length,
    1,
  );
  assert.equal(
    receipt.history.filter(
      (event) => event.eventKey === receipts.LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
    ).length,
    1,
    "an already-adopted success must recover the advisory request exactly once",
  );
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.clipRunId, job.id);
  assert.deepEqual(shot.clip, output);
  assert.equal(shot.takes?.length ?? 0, 0);
});

test("a Run resumes after executed-graph evidence without rereading history", async () => {
  const { job, fence } = await prepareRun(
    "settlement-after-executed",
    { recordOutput: false },
  );
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");

  await settleReferenceRender(
    job,
    job.id,
    { phase: "completed", output, error: null },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("terminal executed evidence must prevent a history reread");
      },
      probeClipSeconds: async () => 5.04,
      freeIfHeavyResident: async () => undefined,
    },
  );

  assert.equal(jobs.getJob(job.id).status, "succeeded");
  const receipt = readGenerationReceipt(job.id);
  assert.equal(receipt.links["output-artifact"].state, "present");
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "executed-graph:terminal").length,
    1,
  );
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.clipRunId, job.id);
  assert.deepEqual(shot.clip, output);
});

test("a failed executed-graph receipt replays its original terminal failure", async () => {
  const { job, fence } = await prepareRun(
    "settlement-executed-failure",
    { recordExecuted: false, recordOutput: false },
  );
  receipts.recordLtxReferenceExecutionFailure({
    runId: job.id,
    promptId: job.id,
    evidence: {
      status: "executed-mismatch",
      ok: false,
      message: "The executed graph changed outside its declared slots.",
    },
  });

  const { executionMemoryFixture } = await import("./execution-memory-fixtures.mjs");
  const { executionMemoryEventKey } = await import("@/lib/receipts/execution-memory");
  const submitted = readGenerationReceipt(job.id).links["submitted-graph"].latestEvent.payload;
  const memory = executionMemoryFixture(job.id, job.id, submitted.graphSha256);
  memory.outcome = "failed";
  appendGenerationReceiptEvidence({ runId: job.id, evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH, eventKey: executionMemoryEventKey(memory), link: "measurements", state: "present", payload: memory });
  assert.deepEqual(readGenerationReceipt(job.id).memoryObservations, [memory]);

  await settleReferenceRender(
    job,
    job.id,
    { phase: "failed", output: null, error: "A different transient error." },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("failed terminal evidence must prevent a history reread");
      },
      freeIfHeavyResident: async () => undefined,
    },
  );

  const terminal = jobs.getJob(job.id);
  assert.equal(terminal.status, "failed");
  assert.match(terminal.lastError, /executed graph changed outside/i);
  const receipt = readGenerationReceipt(job.id);
  assert.equal(receipt.links["executed-graph"].state, "failed");
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "executed-graph:terminal").length,
    1,
  );
  assert.equal(
    receipt.links["executed-graph"].latestEvent.payload.evidence.message,
    "The executed graph changed outside its declared slots.",
  );
  assert.equal(
    receipt.history.filter(
      (event) => event.eventKey === receipts.LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
    ).length,
    0,
    "a failed Run must never claim queued semantic work",
  );
});

test("a freshly completed accepted Run verifies history without rereading the catalog", async () => {
  const { job, fence, compilation } = await prepareRun(
    "settlement-fresh-terminal",
    { recordExecuted: false, recordOutput: false },
  );
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");
  let historyReads = 0;

  await settleReferenceRender(
    job,
    job.id,
    { phase: "completed", output, error: null },
    fence,
    {
      readTerminalHistory: async () => {
        historyReads += 1;
        return {
          [job.id]: {
            prompt: [1, job.id, compilation.workflow, {}, ["1001"]],
            outputs: {},
          },
        };
      },
      probeClipSeconds: async () => 5.04,
      freeIfHeavyResident: async () => undefined,
    },
  );

  assert.equal(historyReads, 1);
  assert.equal(jobs.getJob(job.id).status, "succeeded");
  const receipt = readGenerationReceipt(job.id);
  assert.equal(receipt.links["executed-graph"].state, "present");
  assert.equal(receipt.links["output-artifact"].state, "present");
});

/*
 * A DECODE THAT WAS CUT OFF IS NOT A DURATION (2026-11-19). The output probe used to return however far ffmpeg got
 * before its timeout, and settlement recorded that as the clip's decoded duration. It now rejects with
 * MediaProbeIncompleteError; the fresh settlement holds the Run for the next step to measure again, exactly as it holds
 * an indeterminate poll. An output that decodes to nothing still fails, as before.
 */
async function freshSettlement(name, probeClipSeconds) {
  const { job, fence, compilation } = await prepareRun(name, { recordExecuted: false, recordOutput: false });
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");
  await settleReferenceRender(job, job.id, { phase: "completed", output, error: null }, fence, {
    readTerminalHistory: async () => ({ [job.id]: { prompt: [1, job.id, compilation.workflow, {}, ["1001"]], outputs: {} } }),
    probeClipSeconds, freeIfHeavyResident: async () => undefined,
  });
  return { job, fence };
}

test("an output decode that was cut off holds the Run: no guessed duration settles and no output failure is recorded", async () => {
  const { MediaProbeIncompleteError } = await import("@/lib/comfy/ffmpeg");
  const { job, fence } = await freshSettlement("settlement-probe-cut-off", async () => {
    throw new MediaProbeIncompleteError("ffmpeg did not finish reading settled.mp4: stopped at its 120 s limit. Nothing was measured.");
  });
  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(held.result.settlementHold.status, "integrity-hold");
  assert.match(held.result.settlementHold.message, /decoded duration could not be measured.*120 s limit/);
  assert.equal(readGenerationReceipt(job.id).links["output-artifact"].state, "not-run", "neither a duration nor an output failure was recorded");
  releaseHeldTestJob(job, fence);
});

test("an output that decodes to no video still fails as unreadable", async () => {
  const { job } = await freshSettlement("settlement-probe-empty", async () => 0);
  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError ?? JSON.stringify(settled.result), /unreadable or empty video output/);
});

test("a completed poll with unavailable history stays nonterminal and records no execution failure", async () => {
  const { job, fence } = await prepareRun(
    "settlement-history-unavailable",
    { recordExecuted: false, recordOutput: false },
  );
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");
  let frees = 0;

  await settleReferenceRender(
    job,
    job.id,
    { phase: "completed", output, error: null },
    fence,
    {
      readTerminalHistory: async () => null,
      probeClipSeconds: async () => {
        throw new Error("output must not be probed before execution is observable");
      },
      freeIfHeavyResident: async () => {
        frees += 1;
      },
    },
  );

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(held.result.settlementHold.status, "integrity-hold");
  assert.match(held.result.settlementHold.message, /history.*unavailable/i);
  assert.equal(frees, 0);
  const receipt = readGenerationReceipt(job.id);
  assert.equal(receipt.links["executed-graph"].state, "not-run");
  assert.equal(receipt.links["output-artifact"].state, "not-run");
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "executed-graph:terminal").length,
    0,
  );
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.status, "rendering");
  assert.equal(shot.promptId, job.id);
  releaseHeldTestJob(job, fence);
});

test("a receipt-bound output is reconstructed and byte-checked before first adoption", async () => {
  const { job, fence } = await prepareRun("settlement-output-before-adoption");

  await settleReferenceRender(
    job,
    job.id,
    { phase: "failed", output: null, error: "Comfy history was evicted." },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("executed evidence must prevent a history reread");
      },
      probeClipSeconds: async () => {
        throw new Error("the recorded duration must prevent a second probe");
      },
      freeIfHeavyResident: async () => undefined,
    },
  );

  assert.equal(jobs.getJob(job.id).status, "succeeded");
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.clipRunId, job.id);
  assert.deepEqual(shot.clip, output);
  const receipt = readGenerationReceipt(job.id);
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "output-artifact:terminal").length,
    1,
  );
});

test("already-adopted replay reconstructs a missing mutable candidate from the receipt", async () => {
  const { job, fence } = await prepareRun(
    "settlement-adopted-no-candidate",
    { includeCandidate: false },
  );
  assert.doesNotThrow(() => {
    persistAcceptedReferenceSubmission(job, job.id, fence);
  });
  const adopted = await projectStore.commitVerifiedReferenceClip(
    job.projectId,
    job.shotId,
    job.id,
    output,
    job.payload.referenceSnapshot,
  );
  assert.equal(adopted.outcome, "adopted");
  await fs.rm(path.join(outputDir, output.subfolder, output.filename));

  await settleReferenceRender(
    job,
    job.id,
    { phase: "failed", output: null, error: "history missing" },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("history must not be read");
      },
      probeClipSeconds: async () => {
        throw new Error("artifact must not be re-read");
      },
      freeIfHeavyResident: async () => undefined,
    },
  );

  assert.equal(jobs.getJob(job.id).status, "succeeded");
  assert.deepEqual(jobs.getJob(job.id).result.output, output);
});

test("accepted pre-manifest replay stays idempotent without retroactive model evidence", async () => {
  const { job, fence } = await prepareRun(
    "settlement-historical-pre-manifest",
    {
      recordExecuted: false,
      recordOutput: false,
      historicalPreManifest: true,
    },
  );
  const before = readGenerationReceipt(job.id);
  assert.equal(
    Object.hasOwn(before.links["workflow-package"].latestEvent.payload, "modelManifest"),
    false,
  );
  assert.equal(
    Object.hasOwn(before.links["submitted-graph"].latestEvent.payload, "modelVerification"),
    false,
  );

  try {
    assert.doesNotThrow(() => {
      persistAcceptedReferenceSubmission(job, job.id, fence);
      persistAcceptedReferenceSubmission(job, job.id, fence);
    });

    const after = readGenerationReceipt(job.id);
    assert.equal(
      after.history.filter(
        (event) => event.eventKey === "submitted-graph:accepted",
      ).length,
      1,
    );
    assert.equal(
      Object.hasOwn(after.links["workflow-package"].latestEvent.payload, "modelManifest"),
      false,
    );
    assert.equal(
      Object.hasOwn(after.links["submitted-graph"].latestEvent.payload, "modelVerification"),
      false,
    );
    assert.equal(
      Object.hasOwn(jobs.getJob(job.id).result.templateParity, "modelVerification"),
      false,
    );
    const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(
      job.id,
      job.id,
      job.payload.referenceSnapshot,
    );
    assert.equal(checkpoint.modelManifest, null);
    assert.equal(checkpoint.modelVerification, null);
  } finally {
    releaseHeldTestJob(job, fence);
  }
});

test("a known Comfy prompt id that differs from the requested UUID remains durably trackable", async () => {
  const { job, fence } = await prepareRun(
    "settlement-known-foreign-prompt",
    {
      recordSubmitted: false,
      recordExecuted: false,
      recordOutput: false,
    },
  );
  const actualPromptId = "comfy-returned-a-different-known-id";
  assert.ok(jobs.updateJobStrict(job.id, { promptId: actualPromptId }, fence));
  try {
    assert.doesNotThrow(() => {
      persistAcceptedReferenceSubmission(job, actualPromptId, fence);
    });

    const current = jobs.getJob(job.id);
    assert.equal(current.promptId, actualPromptId);
    assert.equal(current.result.templateParity.status, "submitted");
    assert.equal(current.result.templateParity.promptId, actualPromptId);
    const receipt = readGenerationReceipt(job.id);
    assert.equal(receipt.links["submitted-graph"].state, "present");
    assert.equal(
      receipt.links["submitted-graph"].latestEvent.payload.promptId,
      actualPromptId,
    );
  } finally {
    releaseHeldTestJob(job, fence);
  }
});

test("an accepted callback fails closed when prepared workflow-package evidence was rewritten", async () => {
  const { job, fence } = await prepareRun(
    "settlement-corrupt-prepared-package",
    {
      recordSubmitted: false,
      recordExecuted: false,
      recordOutput: false,
    },
  );
  const before = jobs.getJob(job.id);
  const receiptBefore = readGenerationReceipt(job.id);
  const rewrittenPackage = structuredClone(
    receiptBefore.links["workflow-package"].latestEvent.payload,
  );
  rewrittenPackage.rawSourceSha256 = "f".repeat(64);
  rewrittenPackage.revisionId = `ltx25-i2v@sha256:${rewrittenPackage.rawSourceSha256}`;
  appendGenerationReceiptEvidence({
    runId: job.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "workflow-package:corrupt-rewrite",
    link: "workflow-package",
    state: "present",
    payload: rewrittenPackage,
  });

  try {
    assert.throws(
      () => persistAcceptedReferenceSubmission(job, job.id, fence),
      /pinned source revision|preparation evidence was rewritten|receipt.*corrupt|contradictory immutable history/i,
    );

    const after = jobs.getJob(job.id);
    assert.equal(after.status, before.status);
    assert.deepEqual(after.result, before.result);
    const receiptAfter = readGenerationReceipt(job.id);
    assert.equal(receiptAfter.links["submitted-graph"].state, "not-run");
    assert.equal(
      receiptAfter.history.filter(
        (event) => event.eventKey === "submitted-graph:accepted",
      ).length,
      0,
      "corrupt preparation evidence must not be followed by accepted evidence",
    );
  } finally {
    releaseHeldTestJob(job, fence);
  }
});

test("an accepted callback cannot append evidence or advance after intent mismatch", async () => {
  const { job, fence } = await prepareRun(
    "settlement-conflicting-intent",
    {
      recordSubmitted: false,
      recordExecuted: false,
      recordOutput: false,
    },
  );
  const receiptBefore = readGenerationReceipt(job.id);
  const conflictingIntent = structuredClone(receiptBefore.links.intent.latestEvent.payload);
  conflictingIntent.runEvidence.currentInputs.bindings.seed += 1;
  appendGenerationReceiptEvidence({
    runId: job.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "intent:conflicting-rewrite",
    link: "intent",
    state: "present",
    payload: conflictingIntent,
  });
  const before = jobs.getJob(job.id);

  try {
    assert.throws(
      () => persistAcceptedReferenceSubmission(job, job.id, fence),
      /immutable.*intent|Run evidence conflicts with its durable snapshot/i,
    );

    const after = jobs.getJob(job.id);
    assert.equal(after.status, before.status);
    assert.deepEqual(after.result, before.result);
    const receiptAfter = readGenerationReceipt(job.id);
    assert.equal(receiptAfter.links["submitted-graph"].state, "not-run");
    assert.equal(
      receiptAfter.history.filter(
        (event) => event.eventKey === "submitted-graph:accepted",
      ).length,
      0,
      "conflicting intent must not be followed by accepted evidence",
    );
  } finally {
    releaseHeldTestJob(job, fence);
  }
});

test("a mutable job-result output that conflicts with the receipt is held without adoption", async () => {
  const { job, fence } = await prepareRun("settlement-result-mismatch");
  const wrongOutput = {
    filename: "wrong.mp4",
    subfolder: output.subfolder,
    type: "output",
  };
  assert.ok(
    jobs.mergeJobResultStrict(job.id, { candidateOutput: wrongOutput }, fence),
  );

  await settleReferenceRender(
    job,
    job.id,
    { phase: "failed", output: null, error: "history missing" },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("history must not be read");
      },
      probeClipSeconds: async () => {
        throw new Error("a contradictory result must hold before probing");
      },
      freeIfHeavyResident: async () => undefined,
    },
  );

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(held.result.settlementHold.status, "integrity-hold");
  assert.match(held.result.settlementHold.message, /candidateOutput.*conflicts/i);
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.promptId, job.id);
  assert.equal(shot.clip, null);
  const receipt = readGenerationReceipt(job.id);
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "output-artifact:terminal").length,
    1,
  );
  releaseHeldTestJob(job, fence);
});

test("changed output bytes are held before first adoption without rewriting the receipt", async () => {
  const { job, fence } = await prepareRun("settlement-output-byte-mismatch");
  await fs.writeFile(
    path.join(outputDir, output.subfolder, output.filename),
    "different bytes after the receipt",
  );

  await settleReferenceRender(
    job,
    job.id,
    { phase: "failed", output: null, error: "history missing" },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("history must not be read");
      },
      probeClipSeconds: async () => {
        throw new Error("recorded duration should be reused");
      },
      freeIfHeavyResident: async () => undefined,
    },
  );

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(held.result.settlementHold.status, "integrity-hold");
  assert.match(held.result.settlementHold.message, /bytes.*changed|idempotency conflict/i);
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.promptId, job.id);
  assert.equal(shot.clip, null);
  const receipt = readGenerationReceipt(job.id);
  assert.equal(receipt.links["output-artifact"].state, "present");
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "output-artifact:terminal").length,
    1,
  );
  releaseHeldTestJob(job, fence);
});

test("the reference driver resumes terminal receipt evidence before polling ComfyUI", async () => {
  const { job, fence } = await prepareRun("settlement-prepoll-checkpoint");
  let polls = 0;

  await driveReferenceSettlement(
    job,
    job.id,
    fence,
    async () => {
      polls += 1;
      throw new Error("terminal receipt evidence must bypass polling");
    },
    {
      readTerminalHistory: async () => {
        throw new Error("executed receipt evidence must bypass history");
      },
      probeClipSeconds: async () => {
        throw new Error("recorded duration must bypass probing");
      },
      freeIfHeavyResident: async () => undefined,
    },
  );

  assert.equal(polls, 0);
  assert.equal(jobs.getJob(job.id).status, "succeeded");
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.clipRunId, job.id);
});

test("settlement cannot resurrect a failed input receipt after exact bytes reappear", async () => {
  const { job, fence } = await prepareRun(
    "settlement-input-integrity-replay",
    { recordExecuted: false, recordOutput: false },
  );
  receipts.recordLtxReferenceInputIntegrityFailure({
    runId: job.id,
    error: new LtxReferenceArtifactIntegrityError({
      message: "Observed drift before the process crashed.",
      expected: sourceKeyframeIdentity,
      observed: { sha256: "b".repeat(64), byteLength: sourceBytes.length },
      ref: sourceKeyframe,
    }),
  });
  // prepareRun left the original exact bytes at the same locator, modeling a
  // repair before the successor worker resumes settlement.
  let polls = 0;
  await driveReferenceSettlement(
    job,
    job.id,
    fence,
    async () => {
      polls += 1;
      throw new Error("terminal input-integrity evidence must bypass polling");
    },
    { freeIfHeavyResident: async () => undefined },
  );

  assert.equal(polls, 0);
  assert.equal(jobs.getJob(job.id).status, "failed");
  assert.equal(readGenerationReceipt(job.id).links["input-artifact"].state, "failed");
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.status, "failed");
  assert.equal(shot.promptId, null);
});

test("a contradictory completed poll output is held against the receipt authority", async () => {
  const { job, fence } = await prepareRun("settlement-live-output-mismatch");
  const wrongOutput = {
    filename: "wrong-live.mp4",
    subfolder: output.subfolder,
    type: "output",
  };

  await settleReferenceRender(
    job,
    job.id,
    { phase: "completed", output: wrongOutput, error: null },
    fence,
    {
      readTerminalHistory: async () => {
        throw new Error("history must not be read");
      },
      probeClipSeconds: async () => {
        throw new Error("conflict must hold before probing");
      },
      freeIfHeavyResident: async () => undefined,
    },
  );

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(held.result.settlementHold.status, "integrity-hold");
  assert.match(held.result.settlementHold.message, /poll.*output.*receipt/i);
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.promptId, job.id);
  assert.equal(shot.clip, null);
  releaseHeldTestJob(job, fence);
});

test("a sealed terminal result resumes executed evidence without polling again", async () => {
  const { job, fence } = await prepareRun(
    "settlement-sealed-terminal-result",
    { recordOutput: false },
  );
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      {
        referenceTerminalResult: {
          phase: "completed",
          output,
          error: null,
        },
      },
      fence,
    ),
  );
  let polls = 0;

  await driveReferenceSettlement(
    job,
    job.id,
    fence,
    async () => {
      polls += 1;
      throw new Error("sealed terminal result must bypass polling");
    },
    {
      readTerminalHistory: async () => {
        throw new Error("executed receipt must bypass history");
      },
      probeClipSeconds: async () => 5.04,
      freeIfHeavyResident: async () => undefined,
    },
  );

  assert.equal(polls, 0);
  assert.equal(jobs.getJob(job.id).status, "succeeded");
});

test("an indeterminate poll holds the Run without inventing output failure evidence", async () => {
  const { job, fence } = await prepareRun(
    "settlement-indeterminate-poll",
    { recordExecuted: false, recordOutput: false },
  );

  await driveReferenceSettlement(
    job,
    job.id,
    fence,
    async () => ({
      phase: "indeterminate",
      output: null,
      error: "Lost track of render.",
    }),
    {
      freeIfHeavyResident: async () => undefined,
    },
  );

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(held.result.settlementHold.status, "integrity-hold");
  assert.match(held.result.settlementHold.message, /lost track/i);
  const receipt = readGenerationReceipt(job.id);
  assert.equal(receipt.links["executed-graph"].state, "not-run");
  assert.equal(receipt.links["output-artifact"].state, "not-run");
  const project = await projectStore.getProject(job.projectId);
  const shot = project.shots.find((candidate) => candidate.id === job.shotId);
  assert.equal(shot.status, "rendering");
  assert.equal(shot.promptId, job.id);
  releaseHeldTestJob(job, fence);
});

/*
 * A PROMPT COMFYUI LOST SETTLES AS LOST ON THE SHOT CLIP LANE (2026-09-26).
 *
 * The incident: on the DGX Spark a BF16 clip OOM-killed ComfyUI (10:36 and
 * 14:15 EDT), systemd restarted it empty, and the clip's Run said "running"
 * until a queue kill: 41 unknowns became "Lost track of render.", the Run was
 * held, its lease ran out, it was re-claimed and polled again, forever. These
 * drive the REAL poller (`pollPromptToTerminal`) under `driveReferenceSettlement`
 * with the real receipt ledger, job store and project store; the fakes are
 * ComfyUI's two reads (`readStatus`, `observePrompt`), the clock and the unload.
 *
 * Six fail on the tree before the fix (M1 below is that tree: the poll is
 * handed a hook that never says lost): "settles as lost", "an active read",
 * "a burst", "already recorded", "quotes the Run's own memory" (all held
 * "claimed") and "no evidence" (nothing was counted to keep). "unreadable",
 * "a stop asked for" and "a Run whose ledger" pass before and after, and are
 * guards. Break-tested 2026-09-26, each mutation against the tests it fails:
 *   M1  the hook never says lost (the tree before the fix)       -> the six above
 *   M1b only the final "lost" return dropped                     -> "settles as lost",
 *       "an active read" (the already-recorded path still settles the rest)
 *   M2  an indeterminate read counted as absent                  -> "unreadable"
 *   M3  no clear on an active read                               -> "an active read"
 *   M3b no clear on a positive getRenderStatus read (queued or   -> "a queued status read",
 *       rendering), which never reaches the observer                "a rendering status read"
 *       (these two were added after M3b passed every test here; both also fail under M1)
 *   M4  the 45 s span dropped (accepted-prompt-absence.ts)       -> "a burst" (and the
 *       Workflow Package lane's "a burst of absent re-claims is not time")
 *   M5  no receipt written, "lost" still returned                -> "settles as lost"
 *   M8  "lost" returned although the receipt write threw         -> "no evidence"
 *   M9  a receipt-write throw read as "continue", never re-read  -> "already recorded"
 *   M10 both stop checks dropped from the hook                   -> "a stop asked for"
 *   M11 the ledger promptId check dropped                        -> "a Run whose ledger"
 *   M12 the hook called after the 41-unknown check               -> "a burst"
 *   M14 no confirming second read (confirmAbsentObservation)     -> "settles as lost",
 *       and tests/ltx-reference-safe-stop.test.mjs's handoff race
 */
const { pollPromptToTerminal } = await import("@/lib/projects/render-poll-server");

/**
 * Retire the fixture's Run however the test ends. Every fixture claims the one
 * GPU slot, so a Run left claimed by a failing assertion would block the next
 * test's claim and turn one red test into a column of them.
 */
function retireAfter(t, job) {
  t.after(() => {
    const current = jobs.getJob(job.id);
    if (current && !["succeeded", "failed", "stopped"].includes(current.status)) {
      jobs.updateJob(job.id, { status: "stopped", finishedAt: new Date().toISOString() });
    }
  });
}

const unknownRead = async () => ({ phase: "unknown", output: null, error: null, queuePosition: -1 });

/** The production poll, as runGpuJob builds it, with ComfyUI's status read faked. */
function realPoll(job, hooks, readStatus = unknownRead) {
  return pollPromptToTerminal(job.projectId, job.shotId, job.id, {
    trackingPromptId: job.id,
    persist: false,
    intervalMs: 0,
    maxMs: 60_000,
    readStatus,
    confirmStop: async () => assert.fail("no stop is confirmed in these tests"),
    acceptedAbsence: hooks?.acceptedAbsence,
  });
}

/** A clock that moves `stepMs` each time the hook stamps a check. */
function stepClock(startIso, stepMs) {
  let at = Date.parse(startIso);
  const stamps = [];
  return {
    stamps,
    now: () => {
      const stamp = new Date(at);
      stamps.push(stamp.toISOString());
      at += stepMs;
      return stamp;
    },
    jumpTo: (iso) => {
      at = Date.parse(iso);
    },
  };
}

async function shotOf(job) {
  const project = await projectStore.getProject(job.projectId);
  return project.shots.find((candidate) => candidate.id === job.shotId);
}

const noWait = async () => undefined;

test("a clip whose accepted prompt ComfyUI no longer holds settles as lost once absence spans 45 s, with receipt evidence", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-prompt", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);
  let historyReads = 0;
  let observed = 0;
  const freed = [];

  await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => {
      observed += 1;
      return { state: "absent" };
    },
    waitForConfirmation: noWait,
    now: clock.now,
    readTerminalHistory: async () => {
      historyReads += 1;
      return null;
    },
    freeIfHeavyResident: async () => {
      freed.push(job.id);
    },
  });

  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed", "the Spark's wedge was 'claimed' here, held forever");
  assert.match(settled.lastError, /across 10 checks over 45s; the render is lost/);
  assert.doesNotMatch(settled.lastError, /quarantined/, "a lost prompt is not a quarantined output");
  assert.match(
    settled.lastError,
    /memory telemetry \(context_json\.gpu: preSubmitMemAvailableMb - minMemAvailableMb/,
    "the advice names the memory readings, not only 'render again'",
  );
  assert.equal(settled.result.executionLost.status, "execution-lost");
  assert.equal(settled.result.templateParity.status, "submitted", "no parity failure is invented");
  assert.equal(settled.result.settlementHold ?? null, null);
  assert.equal(historyReads, 0, "settled from the receipt, not from history");
  assert.deepEqual(freed, [job.id], "the resident model is unloaded once");
  assert.equal(observed, 20, "each check is a read and a confirming second read");

  const executed = readGenerationReceipt(job.id).links["executed-graph"];
  assert.equal(executed.state, "failed");
  const evidence = executed.latestEvent.payload.evidence;
  assert.equal(evidence.status, "execution-lost");
  assert.equal(evidence.streak, 10);
  assert.equal(Date.parse(evidence.lastObservedAt) - Date.parse(evidence.firstObservedAt), 45_000);
  assert.equal(evidence.message, settled.lastError);

  const shot = await shotOf(job);
  assert.equal(shot.status, "failed");
  assert.equal(shot.promptId, null, "the shot is released for a new render");
});

test("an active read resets the count: the lost verdict comes 45 s after the next absence, not the first", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-reset", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);
  // `checks` is the index of the check being read: every check is stamped once.
  let checks = 0;

  await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => (checks === 9 ? { state: "active", phase: "rendering" } : { state: "absent" }),
    waitForConfirmation: noWait,
    now: () => {
      checks += 1;
      return clock.now();
    },
    readTerminalHistory: async () => null,
    freeIfHeavyResident: async () => undefined,
  });

  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed");
  const evidence = readGenerationReceipt(job.id).links["executed-graph"].latestEvent.payload.evidence;
  assert.equal(clock.stamps.length, 20, "nine absent checks, the active one, then ten more");
  assert.equal(evidence.firstObservedAt, clock.stamps[10], "the count restarted at the first absence after the active read");
  assert.equal(evidence.lastObservedAt, clock.stamps[19]);
  assert.equal(evidence.streak, 10);
});

/*
 * The other clear: a POSITIVE `getRenderStatus` read (queued, rendering) never
 * reaches the four-state observer, so the test above cannot see it. Nine absent
 * checks span 40 s; then ComfyUI's status read says the prompt is alive. If
 * that read left the count standing, the very next absent check would be the
 * tenth over 45 s and settle a Run that ComfyUI had just reported alive.
 */
for (const positive of ["queued", "rendering"]) {
  test(`a ${positive} status read resets the count: one absent check after it does not settle the Run`, async (t) => {
    const { job, fence } = await prepareRun(`settlement-lost-positive-${positive}`, { recordExecuted: false, recordOutput: false });
    retireAfter(t, job);
    const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);
    let reads = 0;
    let countAfterPositive;
    const readStatus = async () => {
      reads += 1;
      if (reads === 10) return { phase: positive, output: null, error: null, queuePosition: positive === "queued" ? 1 : 0 };
      // The read after the positive one, taken before its own check is counted.
      if (reads === 11) countAfterPositive = jobs.getJob(job.id).result.referenceAcceptedPromptAbsence;
      return unknownRead();
    };

    await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks, readStatus), {
      observePrompt: async () => ({ state: "absent" }),
      waitForConfirmation: noWait,
      now: clock.now,
      readTerminalHistory: async () => null,
      freeIfHeavyResident: async () => undefined,
    });

    assert.equal(countAfterPositive, null, `a ${positive} read clears the durable count`);
    const settled = jobs.getJob(job.id);
    assert.equal(settled.status, "failed");
    const evidence = readGenerationReceipt(job.id).links["executed-graph"].latestEvent.payload.evidence;
    assert.equal(clock.stamps.length, 19, `nine absent checks, the ${positive} read (not a check), then ten more`);
    assert.equal(evidence.firstObservedAt, clock.stamps[9], `the count restarted at the first absence after the ${positive} read`);
    assert.equal(evidence.lastObservedAt, clock.stamps[18]);
    assert.equal(evidence.streak, 10);
  });
}

test("a burst is not time, the hook runs before the lost-track limit, and the count survives into the next claim", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-burst", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 1_000);
  const deps = {
    observePrompt: async () => ({ state: "absent" }),
    waitForConfirmation: noWait,
    now: clock.now,
    readTerminalHistory: async () => null,
    freeIfHeavyResident: async () => undefined,
  };

  // Claim 1: forty-one absent checks a second apart span 40 s, so the poll runs out and holds.
  await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks), deps);
  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed", "forty-one reads in forty seconds are not 45 s of absence");
  assert.match(held.result.settlementHold.message, /lost track/i);
  assert.deepEqual(
    held.result.referenceAcceptedPromptAbsence,
    {
      contractVersion: 1,
      streak: 41,
      firstObservedAt: "2026-09-26T18:15:42.000Z",
      lastObservedAt: "2026-09-26T18:16:22.000Z",
    },
    "the 41st read is counted too: the hook runs before the lost-track limit",
  );
  assert.equal(readGenerationReceipt(job.id).links["executed-graph"].state, "not-run");

  // Claim 2, 46 s after the first absence: its first absent check settles, and the first stamp is kept.
  clock.jumpTo("2026-09-26T18:16:28.000Z");
  await driveReferenceSettlement(jobs.getJob(job.id), job.id, fence, (hooks) => realPoll(job, hooks), deps);
  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed");
  const evidence = readGenerationReceipt(job.id).links["executed-graph"].latestEvent.payload.evidence;
  assert.equal(evidence.streak, 42);
  assert.equal(evidence.firstObservedAt, "2026-09-26T18:15:42.000Z");
  assert.equal(evidence.lastObservedAt, "2026-09-26T18:16:28.000Z");
  assert.match(settled.lastError, /across 42 checks over 46s/);
});

test("a lost receipt already recorded (a write that committed and threw, or a predecessor's) is the verdict", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-already-recorded", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);
  const predecessor = "ComfyUI holds neither the accepted prompt nor a history for it across 12 checks over 45s; the render is lost (recorded by the predecessor).";
  let reads = 0;

  await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => {
      reads += 1;
      if (reads === 12) {
        // A fenced-out predecessor lands its receipt while this worker is still counting.
        receipts.recordLtxReferenceExecutionFailure({
          runId: job.id,
          promptId: job.id,
          evidence: { status: "execution-lost", ok: false, promptId: job.id, message: predecessor },
        });
      }
      return { state: "absent" };
    },
    waitForConfirmation: noWait,
    now: clock.now,
    readTerminalHistory: async () => assert.fail("settled from the receipt"),
    freeIfHeavyResident: async () => undefined,
  });

  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed", "the ledger refuses a second, different receipt; the recorded one settles it");
  assert.equal(settled.lastError, predecessor);
  assert.equal(settled.result.referenceTerminalResult.error, predecessor);
});

test("the lost reason quotes the Run's own memory when this process watched it", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-memory", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);

  await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => ({ state: "absent" }),
    waitForConfirmation: noWait,
    now: clock.now,
    hostMemoryWatch: (promptId) => (promptId === job.id ? { preSubmitMemAvailableMb: 61_234, minMemAvailableMb: 812 } : null),
    readTerminalHistory: async () => null,
    freeIfHeavyResident: async () => undefined,
  });

  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError, /MemAvailable fell from 61234 MB before submission to 812 MB while it was in flight \(60422 MB\)/);
  assert.match(settled.lastError, /killed again by the same shot under the same memory mode/);
});

test("unreadable ComfyUI never counts: indeterminate reads leave the Run held, the shot owned and nothing freed", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-unreadable", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);
  let freed = 0;

  await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => ({ state: "indeterminate", error: "ComfyUI history observation returned HTTP 502." }),
    waitForConfirmation: noWait,
    now: clock.now,
    readTerminalHistory: async () => assert.fail("nothing settles, so history is never read"),
    freeIfHeavyResident: async () => {
      freed += 1;
    },
  });

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.match(held.result.settlementHold.message, /lost track/i);
  assert.equal(held.result.referenceAcceptedPromptAbsence, undefined, "not knowing is not counted");
  assert.equal(readGenerationReceipt(job.id).links["executed-graph"].state, "not-run");
  const shot = await shotOf(job);
  assert.equal(shot.status, "rendering");
  assert.equal(shot.promptId, job.id);
  assert.equal(freed, 0);
});

test("no evidence, no settle: a lost verdict whose receipt cannot be written leaves the Run held and unsealed", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-no-receipt", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);
  let writes = 0;
  let freed = 0;

  await driveReferenceSettlement(job, job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => ({ state: "absent" }),
    waitForConfirmation: noWait,
    now: clock.now,
    recordExecutionFailure: () => {
      writes += 1;
      throw new Error("disk full");
    },
    readTerminalHistory: async () => null,
    freeIfHeavyResident: async () => {
      freed += 1;
    },
  });

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(held.result.referenceTerminalResult, undefined, "nothing is sealed without evidence, so the next claim polls again");
  assert.equal(held.result.referenceAcceptedPromptAbsence.streak, 41, "the count is kept for the next claim");
  assert.equal(writes, 32, "every absent check from the verdict on tried the receipt again");
  assert.equal(readGenerationReceipt(job.id).links["executed-graph"].state, "not-run");
  const shot = await shotOf(job);
  assert.equal(shot.status, "rendering");
  assert.equal(shot.promptId, job.id);
  assert.equal(freed, 0);
});

test("a stop asked for is the stop path's: the count never settles a Run the artist stopped", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-stop", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  jobs.requestStopJob(job.id);
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);

  await driveReferenceSettlement(jobs.getJob(job.id), job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => ({ state: "absent" }),
    waitForConfirmation: noWait,
    now: clock.now,
    readTerminalHistory: async () => null,
    freeIfHeavyResident: async () => undefined,
  });

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed", "this poll has no stop confirmation wired, so it holds; the stop path settles it");
  assert.equal(held.result.referenceAcceptedPromptAbsence, undefined);
  assert.equal(readGenerationReceipt(job.id).links["executed-graph"].state, "not-run");
});

test("a Run whose ledger promptId is not this prompt is never counted: acceptance is proven, not inferred", async (t) => {
  const { job, fence } = await prepareRun("settlement-lost-prompt-identity", { recordExecuted: false, recordOutput: false });
  retireAfter(t, job);
  jobs.updateJob(job.id, { promptId: null });
  const clock = stepClock("2026-09-26T18:15:42.000Z", 5_000);
  let observed = 0;

  await driveReferenceSettlement(jobs.getJob(job.id), job.id, fence, (hooks) => realPoll(job, hooks), {
    observePrompt: async () => {
      observed += 1;
      return { state: "absent" };
    },
    waitForConfirmation: noWait,
    now: clock.now,
    readTerminalHistory: async () => null,
    freeIfHeavyResident: async () => undefined,
  });

  const held = jobs.getJob(job.id);
  assert.equal(held.status, "claimed");
  assert.equal(observed, 0, "ComfyUI is not even asked");
  assert.equal(held.result.referenceAcceptedPromptAbsence, undefined);
});

/*
 * THE FILM'S SOUNDTRACK MEASUREMENT IS ADDITIVE (Visualize v2, 2026-09-27).
 * The CPU soundtrack runner appends `measurements:soundtrack:v1` to a settled
 * clip Run. The settlement checkpoint reads the measurements link strictly and
 * called any key it did not know "unrecognized or rewritten evidence", so one
 * appended event would have made every measured clip's receipt unreadable to
 * settlement and crash replay.
 *
 * Break-tested 2026-09-27: removing FILM_SOUNDTRACK_EVENT_KEY from the allowed
 * set in lib/receipts/ltx-reference.ts fails the first test with exactly that
 * message; dropping the output-sha check fails the second.
 */
test("a soundtrack measurement on a settled clip leaves its settlement checkpoint readable", async () => {
  const { FILM_SOUNDTRACK_EVENT_KEY } = await import("@/lib/film/soundtrack-model");
  const { soundtrackReceiptPayload } = await import("@/lib/film/soundtrack-runner-server");
  const { job, fence, outputArtifact } = await prepareRun("settlement-soundtrack");
  try {
    appendGenerationReceiptEvidence({
      runId: job.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
      eventKey: FILM_SOUNDTRACK_EVENT_KEY,
      link: "measurements",
      state: "present",
      payload: soundtrackReceiptPayload(outputArtifact.sha256, {
        clip: { frames: 145, fps: 24, width: 1536, height: 864 },
        motion: { envelope: [null, 1.2, 1.3] },
        track: { state: "present", rmsDbfs: -40, envelope: [0, 1, 0] },
      }),
    });
    const receipt = readGenerationReceipt(job.id);
    assert.equal(receipt.links.measurements.latestEvent.eventKey, FILM_SOUNDTRACK_EVENT_KEY, "the soundtrack event is the latest measurement");
    const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(job.id, job.id, job.payload.referenceSnapshot);
    assert.equal(checkpoint.output.state, "present");
    assert.equal(checkpoint.output.sha256, outputArtifact.sha256);
    assert.equal(checkpoint.output.durationSeconds, 6.04, "the media probe's duration still answers");
  } finally {
    releaseHeldTestJob(job, fence);
  }
});

test("a soundtrack measurement naming other bytes than the receipt's output is refused as a conflict", async () => {
  const { FILM_SOUNDTRACK_EVENT_KEY } = await import("@/lib/film/soundtrack-model");
  const { soundtrackReceiptPayload } = await import("@/lib/film/soundtrack-runner-server");
  const { job, fence } = await prepareRun("settlement-soundtrack-other-bytes");
  try {
    appendGenerationReceiptEvidence({
      runId: job.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
      eventKey: FILM_SOUNDTRACK_EVENT_KEY,
      link: "measurements",
      state: "present",
      payload: soundtrackReceiptPayload("d".repeat(64), {
        clip: { frames: 145, fps: 24, width: 1536, height: 864 },
        motion: { envelope: [null, 1.2] },
        track: { state: "no generated track" },
      }),
    });
    assert.throws(
      () => receipts.readLtxReferenceSettlementCheckpoint(job.id, job.id, job.payload.referenceSnapshot),
      /soundtrack measurement conflicts with the receipt-bound output/,
    );
  } finally {
    releaseHeldTestJob(job, fence);
  }
});

/*
 * A BRIDGE'S ARRIVAL MAP IS ADDITIVE TOO (Visualize v2 #3, 2026-09-27). The
 * same CPU runner appends `measurements:arrival:v1` to a settled bridge Run.
 * Without it in the checkpoint's allowed set, one measured bridge would read
 * as rewritten evidence to settlement and crash replay.
 *
 * Break-tested 2026-09-27: removing FILM_ARRIVAL_EVENT_KEY from the allowed
 * set in lib/receipts/ltx-reference.ts fails the first test with "unrecognized
 * or rewritten evidence"; dropping the arrival output-sha check fails the
 * second.
 */
function arrivalMeasured() {
  const pair = { frames: 3, eventShare: 0.2, arrivedShare: 1, neverShare: 0, arrivalCurve: [0, 0.5, 1], arrivalFrames: { p10: 1, p50: 1, p90: 2 }, trail: { alpha: [0, 0.5, 1], rest: [0, 0.1, 0] }, shape: null, floor: { share: 0, curve: [0, 0, 0], rule: "test" } };
  return { ok: true, state: "measured", refusal: null, clip: { frames: 3, fps: 24, width: 1536, height: 864 }, analysis: { width: 848, height: 480, blurSigma: 2, maskTau: 40, cutJump: 0.5 }, ends: pair, stills: pair, cut: null, distances: { firstFrameToOpening: 1, lastFrameToLanding: 1, lastFrameToLandingInEvent: 1, landingToOpeningInEvent: 40, unit: "test" }, camera: null, files: {} };
}

test("an arrival map on a settled bridge leaves its settlement checkpoint readable", async () => {
  const { FILM_ARRIVAL_EVENT_KEY } = await import("@/lib/film/arrival-model");
  const { arrivalReceiptPayload } = await import("@/lib/film/soundtrack-runner-server");
  const { job, fence, outputArtifact } = await prepareRun("settlement-arrival");
  try {
    appendGenerationReceiptEvidence({
      runId: job.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
      eventKey: FILM_ARRIVAL_EVENT_KEY,
      link: "measurements",
      state: "present",
      payload: arrivalReceiptPayload(outputArtifact.sha256, arrivalMeasured(), { opening: { sha256: "a".repeat(64), file: "start.png" }, landing: { sha256: "b".repeat(64), file: "end.png" } }, "c".repeat(64)),
    });
    const receipt = readGenerationReceipt(job.id);
    assert.equal(receipt.links.measurements.latestEvent.eventKey, FILM_ARRIVAL_EVENT_KEY, "the arrival event is the latest measurement");
    const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(job.id, job.id, job.payload.referenceSnapshot);
    assert.equal(checkpoint.output.state, "present");
    assert.equal(checkpoint.output.sha256, outputArtifact.sha256);
    assert.equal(checkpoint.output.durationSeconds, 6.04, "the media probe's duration still answers");
  } finally {
    releaseHeldTestJob(job, fence);
  }
});

test("an arrival map naming other bytes than the receipt's output is refused as a conflict", async () => {
  const { FILM_ARRIVAL_EVENT_KEY } = await import("@/lib/film/arrival-model");
  const { arrivalReceiptPayload } = await import("@/lib/film/soundtrack-runner-server");
  const { job, fence } = await prepareRun("settlement-arrival-other-bytes");
  try {
    appendGenerationReceiptEvidence({
      runId: job.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
      eventKey: FILM_ARRIVAL_EVENT_KEY,
      link: "measurements",
      state: "present",
      payload: arrivalReceiptPayload("d".repeat(64), arrivalMeasured(), { opening: { sha256: "a".repeat(64), file: "start.png" }, landing: { sha256: "b".repeat(64), file: "end.png" } }, "c".repeat(64)),
    });
    assert.throws(
      () => receipts.readLtxReferenceSettlementCheckpoint(job.id, job.id, job.payload.referenceSnapshot),
      /arrival measurement conflicts with the receipt-bound output/,
    );
  } finally {
    releaseHeldTestJob(job, fence);
  }
});


/** Proposed real receipt/shot-owner integration checks; never touches Comfy or loads a model. */
async function referenceMemoryFixture(fixture, { checkpoint, history, drain, appendError = false, stopType = "execution_success" } = {}) {
  const memory = await import("@/lib/projects/workflow-execution-memory-server");
  const { job, fence, compilation } = fixture;
  const prepared = readGenerationReceipt(job.id).links["workflow-package"].latestEvent.payload;
  let at = checkpoint ? checkpoint.watch.checkpointAtMs + 1000 : 1000;
  const log = [];
  const assertLive = () => { assert.ok(jobs.ownsActiveJobLease(job.id, fence), "memory writer retains the real job lease"); };
  const session = memory.createWorkflowExecutionMemorySession({
    runId: job.id, evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH, checkpoint,
    assertLive, now: () => at,
    persist(value) {
      assert.ok(jobs.mergeJobResultStrict(job.id, { executionMemoryCheckpoint: value }, fence));
      log.push(value.watch.finalized ? "sealed" : "checkpoint");
    },
  }, {
    clockAlignment: "same-host",
    readStats: async () => ({ observedAtMs: at, stats: { system: { ram_total: 1000000, ram_free: 500000, argv: ["main.py", "--gpu-only"] },
      devices: [{ name: "NVIDIA GB10", vram_total: 1000000, vram_free: 500000, torch_vram_total: 100000, torch_vram_free: 10000 }] } }),
    register: () => ({ drain: async () => { log.push("drain"); if (drain) await drain(); }, dispose() { log.push("dispose"); } }),
    readReceipt: readGenerationReceipt,
    append(input) {
      if (appendError) throw new Error("test receipt unavailable");
      assert.deepEqual(jobs.getJob(job.id).result.executionMemoryCheckpoint.watch.finalized, input.payload);
      log.push("append");
      return appendGenerationReceiptEvidence(input);
    },
  });
  if (!checkpoint) await session.startPrepared({
    profileId: "dgx-spark", promptId: job.id, submittedGraphSha256: compilation.receipt.submittedGraphSha256,
    workload: memory.referenceExecutionMemoryWorkload({ timeline: job.payload.referenceSnapshot.timeline,
      receipt: compilation.receipt, packageId: prepared.packageId, revisionId: prepared.revisionId,
      modelManifestSha256: prepared.modelManifest?.manifestSha256 ?? null }),
  });
  const terminalHistory = () => ({ [job.id]: {
    prompt: [1, job.id, compilation.workflow, {}, ["1001"]], outputs: {},
    status: { completed: true, status_str: "success", messages: [
      ["execution_start", { prompt_id: job.id, timestamp: 1100 }],
      [stopType, { prompt_id: job.id, timestamp: 5000 }],
    ] },
  } });
  const hooks = memory.referenceExecutionMemorySettlement(session, {
    assertLive,
    readTerminalHistory: history ?? (async () => terminalHistory()),
    async observePrompt(promptId, onHistory) {
      assert.equal(promptId, job.id); onHistory(terminalHistory());
      return { state: "terminal", status: { phase: stopType === "execution_success" ? "completed" : "failed", output: stopType === "execution_success" ? output : null, error: null, queuePosition: -1 } };
    },
    readExecutedGraphSha256() {
      const saved = receipts.readLtxReferenceSettlementCheckpoint(job.id, jobs.getJob(job.id).promptId, job.payload.referenceSnapshot);
      return saved.executed.state === "present" ? saved.executed.graphSha256 : null;
    },
    async freeIfHeavyResident() {
      const project = await projectStore.getProject(job.projectId);
      assert.notEqual(project.shots[0].promptId, job.id, "shot owner released before memory free");
      assert.ok(jobs.getJob(job.id).result.executionMemoryCheckpoint.watch.finalized, "sealed bytes precede free");
      log.push("free");
    },
    advisory(error) { log.push("advisory:" + String(error)); },
  });
  return { session, hooks, log, history: terminalHistory, clock(value) { at = value; } };
}

test("reference capture seals through real fresh settlement before free and records accepted compiled geometry", async () => {
  const fixture = await prepareRun("settlement-memory-fresh", { recordExecuted: false, recordOutput: false });
  const memory = await referenceMemoryFixture(fixture);
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");
  memory.clock(6000);
  await settleReferenceRender(fixture.job, fixture.job.id, { phase: "completed", output, error: null }, fixture.fence, {
    ...memory.hooks, probeClipSeconds: async () => 5.04,
  });
  assert.equal(jobs.getJob(fixture.job.id).status, "succeeded");
  const observation = readGenerationReceipt(fixture.job.id).memoryObservations[0];
  assert.equal(observation.outcome, "succeeded");
  assert.equal(observation.executedGraphSha256, stableJsonSha256(fixture.compilation.workflow));
  assert.equal(observation.workload.bound.frameCount, null);
  assert.ok(memory.log.indexOf("append") < memory.log.indexOf("free"));
  assert.equal(memory.log.filter((entry) => entry === "free").length, 1);
  memory.session.dispose();
});

test("reference capture restores a held checkpoint and adopted replay uses saved history without a fresh probe", async () => {
  const fixture = await prepareRun("settlement-memory-held", { recordExecuted: false, recordOutput: false });
  const first = await referenceMemoryFixture(fixture, { history: async () => null });
  first.clock(2000);
  await settleReferenceRender(fixture.job, fixture.job.id, { phase: "completed", output, error: null }, fixture.fence, {
    ...first.hooks, probeClipSeconds: async () => assert.fail("held history has no output adoption"),
  });
  assert.ok(!first.log.includes("free"));
  first.clock(6000); first.session.noteHistory(first.history());
  const checkpoint = jobs.getJob(fixture.job.id).result.executionMemoryCheckpoint;
  first.session.dispose();
  receipts.recordLtxReferenceExecutedGraph({ runId: fixture.job.id, promptId: fixture.job.id, workflow: fixture.compilation.workflow, parityEvidence: { status: "verified", ok: true } });
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), "video bytes");
  await receipts.recordLtxReferenceOutput({ runId: fixture.job.id, output, durationSeconds: 5.04, mediaKind: "video" });
  await projectStore.commitVerifiedReferenceClip(fixture.job.projectId, fixture.job.shotId, fixture.job.id, output, fixture.job.payload.referenceSnapshot);
  await fs.rm(path.join(outputDir, output.subfolder, output.filename));
  const resumed = await referenceMemoryFixture(fixture, { checkpoint, history: async () => assert.fail("adopted receipt replay never reads Comfy history") });
  await settleReferenceRender(fixture.job, fixture.job.id, { phase: "failed", output: null, error: "old history absent" }, fixture.fence, {
    ...resumed.hooks, probeClipSeconds: async () => assert.fail("adopted artifact is not re-probed"),
  });
  assert.equal(jobs.getJob(fixture.job.id).status, "succeeded");
  const observation = readGenerationReceipt(fixture.job.id).memoryObservations[0];
  assert.equal(observation.outcome, "succeeded");
  assert.equal(observation.coverage.restartGaps, 1);
  assert.equal(resumed.log.filter((entry) => entry === "free").length, 1);
  resumed.session.dispose();
});

test("explicit reference Stop releases its owner once even when memory receipt append fails", async () => {
  const fixture = await prepareRun("settlement-memory-stop", { recordExecuted: false, recordOutput: false });
  const memory = await referenceMemoryFixture(fixture, { appendError: true });
  memory.clock(6000); jobs.requestStopJob(fixture.job.id);
  const { resolveReferenceStopRequest } = await import("@/lib/projects/render-job-server");
  const result = await resolveReferenceStopRequest(fixture.job, fixture.fence, {
    cancelPrompt: async () => {},
    observePrompt: async () => ({ state: "absent" }),
    waitForConfirmation: async () => {},
    freeIfHeavyResident: memory.hooks.freeIfHeavyResident,
  });
  assert.equal(result, "stopped");
  const settled = jobs.getJob(fixture.job.id);
  assert.equal(settled.status, "stopped");
  assert.equal(settled.result.executionMemoryCheckpoint.watch.finalized.outcome, "unknown", "absence never invents an engine interruption");
  assert.equal(settled.result.executionMemoryCheckpoint.recordedEventKey, null);
  assert.match(settled.result.executionMemoryCheckpoint.appendError, /test receipt unavailable/);
  assert.equal(memory.log.filter((entry) => entry === "free").length, 1);
  memory.session.dispose();
});

test("reference safe Stop preserves observed interruption and completed-race windows through receipt replay", async () => {
  for (const [stopType, outcome] of [["execution_interrupted", "interrupted"], ["execution_success", "succeeded"]]) {
    const fixture = await prepareRun("settlement-memory-observed-" + outcome, { recordExecuted: true, recordOutput: outcome === "succeeded" });
    const memory = await referenceMemoryFixture(fixture, { stopType, history: async () => assert.fail("executed receipt replay must not reread history") });
    memory.clock(6000); jobs.requestStopJob(fixture.job.id);
    const { resolveReferenceStopRequest } = await import("@/lib/projects/render-job-server");
    const disposition = await resolveReferenceStopRequest(fixture.job, fixture.fence, {
      cancelPrompt: async () => {}, observePrompt: memory.hooks.observePrompt,
      waitForConfirmation: async () => {}, freeIfHeavyResident: memory.hooks.freeIfHeavyResident,
    });
    assert.equal(disposition, "continue", "the existing owner sends terminal observations to ordinary settlement");
    assert.ok(!memory.log.includes("free"));
    await settleReferenceRender(fixture.job, fixture.job.id,
      { phase: outcome === "succeeded" ? "completed" : "failed", output: outcome === "succeeded" ? output : null, error: outcome === "succeeded" ? null : "interrupted" },
      fixture.fence, { ...memory.hooks, probeClipSeconds: async () => 6.04 });
    assert.equal(memory.log.filter((entry) => entry === "free").length, 1, `${outcome}: settlement must use the memory-sealing release owner exactly once`);
    assert.equal(jobs.getJob(fixture.job.id).result.executionMemoryCheckpoint.appendError, null);
    const observation = readGenerationReceipt(fixture.job.id).memoryObservations[0];
    assert.ok(observation, `${outcome}: settlement must append its sealed memory observation before becoming terminal`);
    assert.equal(observation.outcome, outcome);
    assert.deepEqual(observation.window, { source: "comfy-history", startMs: 1100, endMs: 5000 });
    if (outcome === "succeeded") assert.equal(jobs.getJob(fixture.job.id).status, "succeeded", "completed output wins the Stop race");
    assert.equal(memory.log.filter((entry) => entry === "free").length, 1);
    memory.session.dispose();
  }
});


test("execution memory evidence preserves the LTX media probe and settlement replay", async () => {
  const { executionMemoryFixture } = await import("./execution-memory-fixtures.mjs");
  const { executionMemoryEventKey } = await import("@/lib/receipts/execution-memory");
  const { job, fence, outputArtifact } = await prepareRun("settlement-execution-memory");
  try {
    const before = readGenerationReceipt(job.id);
    const submitted = before.links["submitted-graph"].latestEvent.payload;
    const payload = executionMemoryFixture(job.id, job.id, submitted.graphSha256);
    appendGenerationReceiptEvidence({ runId: job.id, evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH, eventKey: executionMemoryEventKey(payload), link: "measurements", state: "present", payload });
    const receipt = readGenerationReceipt(job.id);
    assert.equal(receipt.status, "available", receipt.message);
    assert.deepEqual(receipt.memoryObservations, [payload]);
    assert.equal(receipt.links.measurements.latestEvent.eventKey, executionMemoryEventKey(payload));
    const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(job.id, job.id, job.payload.referenceSnapshot);
    assert.equal(checkpoint.output.state, "present");
    assert.equal(checkpoint.output.sha256, outputArtifact.sha256);
    assert.equal(checkpoint.output.durationSeconds, 6.04, "execution evidence does not replace the media probe's duration authority");
  } finally {
    releaseHeldTestJob(job, fence);
  }
});
