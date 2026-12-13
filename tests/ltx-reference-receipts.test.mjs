import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ltxAdmissionState,
  ltxReferenceSnapshotV3,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-ltx-reference-receipts-"));
const inputDir = path.join(tmp, "comfy-input");
const outputDir = path.join(tmp, "comfy-output");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const { readWorkflowCatalogSource } = await import("@/lib/comfy/workflow-catalog");
const { buildLtxReference } = await import("@/lib/comfy/ltx-reference-lane");
const { LTX25_I2V_MODEL_MANIFEST } = await import("@/lib/comfy/ltx25-i2v-package");
const { ltxClipDims } = await import("@/lib/comfy/clip-dims");
const { LTX_LEAN_DEFAULTS } = await import("@/lib/comfy/pipeline-controls");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { promoteToInput } = await import("@/lib/comfy/comfy-io");
const receipts = await import("@/lib/receipts/ltx-reference");
const {
  appendGenerationReceiptEvidence,
  initializeGenerationReceipt,
} = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { cockpitDb } = await import("@/lib/server/sqlite");
const {
  LtxReferenceArtifactIntegrityError,
} = await import("@/lib/projects/ltx-reference-source-server");

const inputBytes = Buffer.from("exact promoted keyframe bytes\n", "utf8");
const candidateBytes = Buffer.from("exact candidate clip bytes\n", "utf8");
const staleBytes = Buffer.from("stale clip bytes that must never be bound\n", "utf8");
const inputRef = { filename: "promoted.png", subfolder: "reference", type: "input" };
const candidateRef = { filename: "candidate.mp4", subfolder: "video/reference", type: "output" };
const staleRef = { filename: "stale.mp4", subfolder: "video/reference", type: "output" };

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inputIdentity = { sha256: sha256(inputBytes), byteLength: inputBytes.length };
const modelVerification = {
  manifestSha256: LTX25_I2V_MODEL_MANIFEST.manifestSha256,
  verifiedAt: "2026-07-13T19:59:59.000Z",
  artifacts: LTX25_I2V_MODEL_MANIFEST.artifacts.map(
    ({ role, locator, byteLength, sha256: artifactSha256 }) => ({
      role,
      locator,
      byteLength,
      sha256: artifactSha256,
    }),
  ),
};

function createReferenceRun({ projectId, shotId, prompt, seed, outputPrefix }) {
  const snapshot = ltxReferenceSnapshotV3({
    projectId,
    shotId,
    prompt,
    seed,
    sourceKeyframe: inputRef,
    frozenKeyframe: inputRef,
    sourceKeyframeIdentity: inputIdentity,
    admissionState: ltxAdmissionState(),
    outputPrefix,
    timeline: {
      width: 1920,
      height: 1080,
      fps: 24,
      requestedDurationSeconds: 5.04,
    },
  });
  return jobs.createRenderStageJob({
    projectId,
    shotId,
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot: snapshot,
  });
}

function referenceIntentPayload(evidence, overrides = {}) {
  const current = evidence.currentInputs;
  return {
    contractVersion: 1,
    projectId: current.run.projectId,
    shotId: current.run.shotId,
    stage: "clip",
    lane: "ltx-template-reference",
    engine: "ltx",
    runEvidence: evidence,
    admissionContext: {
      method: "motion",
      motionEngine: "ltx",
      preservedShotState: ltxAdmissionState(),
      selectedLocator: inputRef,
      cockpitTimelineMetadata: {
        width: 1920,
        height: 1080,
        fps: 24,
        requestedDurationSeconds: 5.04,
        submittedAsWorkflowSlots: false,
      },
    },
    ...overrides,
  };
}

await fs.mkdir(path.join(inputDir, inputRef.subfolder), { recursive: true });
await fs.mkdir(path.join(outputDir, candidateRef.subfolder), { recursive: true });
await fs.writeFile(path.join(inputDir, inputRef.subfolder, inputRef.filename), inputBytes);
await fs.writeFile(path.join(outputDir, candidateRef.subfolder, candidateRef.filename), candidateBytes);
await fs.writeFile(path.join(outputDir, staleRef.subfolder, staleRef.filename), staleBytes);

const run = createReferenceRun({
  projectId: "receipt-project",
  shotId: "receipt-shot",
  prompt: "Raw user prompt; no intermediary rewrite.",
  seed: 4242,
  outputPrefix: "video/receipt-project/reference",
});

const source = await readWorkflowCatalogSource("ltx25-i2v");
const sourceWorkflow = source.parsed;
/**
 * Local adapter so this file's many fixtures read unchanged after the lane
 * became 2.5-only. `buildLtxI2vReference` compiled the 2.3 template with four
 * bindings; the sovereign lane now compiles ltx25-i2v with eight, and the
 * receipt reconstructs all eight from the admitted snapshot.
 */
function buildLtxI2vReference(workflow, rawSha256, params, timeline = fixtureTimeline) {
  // Timing must be derived from the SAME snapshot the receipt will check
  // against; tests with their own snapshot (e.g. the legacy v2 fixture) pass it.
  const dims = ltxClipDims(
    timeline.width,
    timeline.height,
    timeline.targetPixels ?? LTX_LEAN_DEFAULTS.targetPixels,
  );
  return buildLtxReference(workflow, rawSha256, params, {
    width: dims.width,
    height: dims.height,
    fps: timeline.fps,
    durationSeconds: timeline.requestedDurationSeconds,
  });
}

// Mirror expectedReferenceSlots: the receipt reconstructs geometry from the
// admitted snapshot, so the fixture must bind the same eight values.
const fixtureTimeline = run.payload.referenceSnapshot.timeline;
const fixtureDims = ltxClipDims(
  fixtureTimeline.width,
  fixtureTimeline.height,
  fixtureTimeline.targetPixels ?? LTX_LEAN_DEFAULTS.targetPixels,
);
const compilation = buildLtxReference(
  sourceWorkflow,
  source.rawSha256,
  {
    prompt: "Raw user prompt; no intermediary rewrite.",
    negativePrompt: "",
    referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
    seed: 4242,
    outputPrefix: "video/receipt-project/reference",
  },
  {
    width: fixtureDims.width,
    height: fixtureDims.height,
    fps: fixtureTimeline.fps,
    durationSeconds: fixtureTimeline.requestedDurationSeconds,
  },
);

function appendManualPreparation(preparedRun, preparedCompilation) {
  const append = (eventKey, link, state, payload) => appendGenerationReceiptEvidence({
    runId: preparedRun.id,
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
    slots: preparedCompilation.receipt.slots,
  });
  append("submitted-graph:candidate-prepared", "submitted-graph", "not-run", {
    reason: "Candidate graph compiled, but ComfyUI has not accepted /prompt.",
    candidateGraphSha256: preparedCompilation.receipt.submittedGraphSha256,
    candidateGraph: preparedCompilation.workflow,
  });
  append("input-artifact:prepared", "input-artifact", "present", {
    contractVersion: 1,
    artifactId: `sha256:${inputIdentity.sha256}`,
    sha256: inputIdentity.sha256,
    byteLength: inputIdentity.byteLength,
    mediaKind: "image",
    locator: inputRef,
  });
}

await receipts.recordLtxReferencePreparation({
  runId: run.id,
  snapshot: run.payload.referenceSnapshot,
  source,
  compilation,
  inputImage: inputRef,
});
receipts.recordLtxReferenceSubmittedGraph({
  runId: run.id,
  promptId: run.id,
  workflow: compilation.workflow,
  modelVerification,
});
receipts.recordLtxReferenceSubmittedGraph({
  runId: run.id,
  promptId: run.id,
  workflow: compilation.workflow,
  modelVerification,
});
receipts.recordLtxReferenceExecutedGraph({
  runId: run.id,
  promptId: run.id,
  workflow: compilation.workflow,
  parityEvidence: {
    status: "verified",
    ok: true,
    checkedAt: "2026-07-13T20:00:00.000Z",
  },
});
receipts.recordLtxReferenceExecutedGraph({
  runId: run.id,
  promptId: run.id,
  workflow: compilation.workflow,
  parityEvidence: {
    status: "verified",
    ok: true,
    checkedAt: "2026-07-13T20:05:00.000Z",
  },
});
const outputIdentity = await receipts.recordLtxReferenceOutput({
  runId: run.id,
  output: candidateRef,
  durationSeconds: 5.04,
  mediaKind: "video",
});

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("the LTX receipt binds the catalog revision, both graphs, exact input, and exact candidate output by SHA-256", () => {
  const receipt = readGenerationReceipt(run.id);
  assert.equal(receipt.status, "available");
  assert.deepEqual(receipt.links.intent.latestEvent.payload, {
    contractVersion: 1,
    projectId: "receipt-project",
    shotId: "receipt-shot",
    stage: "clip",
    lane: "ltx-template-reference",
    engine: "ltx",
    runEvidence: run.payload.referenceSnapshot.intent.runEvidence,
    admissionContext: {
      method: "motion",
      motionEngine: null,
      preservedShotState: ltxAdmissionState(),
      // An ordinary take opens on its own keyframe. The other two kinds are
      // asserted in "the receipt names where the start frame came from" below.
      startFrameAuthority: { kind: "shot-keyframe" },
      selectedLocator: inputRef,
      cockpitTimelineMetadata: {
        width: 1920,
        height: 1080,
        fps: 24,
        requestedDurationSeconds: 5.04,
        submittedAsWorkflowSlots: false,
      },
    },
  });

  const workflowPackage = receipt.links["workflow-package"].latestEvent.payload;
  assert.equal(workflowPackage.revisionId, `ltx25-i2v@sha256:${source.rawSha256}`);
  assert.equal(workflowPackage.rawSourceSha256, source.rawSha256);
  assert.equal(workflowPackage.sourceGraphSha256, source.structuralSha256);
  assert.equal(compilation.receipt.sourceGraphSha256, source.structuralSha256);
  assert.deepEqual(workflowPackage.modelManifest, LTX25_I2V_MODEL_MANIFEST);

  const submitted = receipt.links["submitted-graph"].latestEvent.payload;
  assert.equal(submitted.graphSha256, compilation.receipt.submittedGraphSha256);
  assert.equal(submitted.graphSha256, stableJsonSha256(submitted.graph));
  assert.deepEqual(submitted.modelVerification, modelVerification);
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "submitted-graph:accepted").length,
    1,
    "post-acceptance crash replay must not duplicate submitted evidence",
  );
  const executed = receipt.links["executed-graph"].latestEvent.payload;
  assert.equal(executed.graphSha256, compilation.receipt.submittedGraphSha256);
  assert.equal(executed.graphSha256, stableJsonSha256(executed.graph));
  assert.equal(Object.hasOwn(executed.parity, "checkedAt"), false);
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "executed-graph:terminal").length,
    1,
    "re-verification time cannot turn a crash replay into a new fact",
  );

  const input = receipt.links["input-artifact"].latestEvent.payload;
  assert.equal(input.sha256, sha256(inputBytes));
  assert.equal(input.artifactId, `sha256:${sha256(inputBytes)}`);
  assert.deepEqual(input.locator, inputRef);

  const output = receipt.links["output-artifact"].latestEvent.payload;
  assert.equal(output.sha256, sha256(candidateBytes));
  assert.notEqual(output.sha256, sha256(staleBytes));
  assert.deepEqual(output.locator, candidateRef);
  assert.deepEqual(outputIdentity, {
    sha256: sha256(candidateBytes),
    byteLength: candidateBytes.length,
  });
  const measurement = receipt.links.measurements.latestEvent.payload;
  assert.equal(measurement.artifactSha256, output.sha256);
  assert.deepEqual(measurement.measurements[0].instrument, {
    id: "ffmpeg-decoded-video-duration",
    version: "1",
  });
  assert.equal(measurement.measurements[0].value, 5.04);
});

test("Experiment baseline authority resolves only from the exact immutable LTX intent", () => {
  const baseline = receipts.readLtxReferenceReceiptBaseline({
    runId: run.id,
    name: "known-good LTX baseline",
  });
  assert.equal(baseline.receiptRunId, run.id);
  assert.equal(
    baseline.receiptEventId,
    readGenerationReceipt(run.id).links.intent.latestEvent.eventId,
  );
  assert.deepEqual(baseline.evidence, run.payload.referenceSnapshot.intent.runEvidence);
});

test("generic non-LTX Run rows cannot masquerade as an Experiment baseline", () => {
  const generic = jobs.createRenderStageJob({
    projectId: "generic-baseline-project",
    shotId: "generic-baseline-shot",
    stage: "keyframe",
  });
  const evidence = ltxReferenceSnapshotV3({
    runId: generic.id,
    projectId: generic.projectId,
    shotId: generic.shotId,
    prompt: "A generic keyframe Run must not become LTX baseline authority.",
    sourceKeyframe: inputRef,
    frozenKeyframe: inputRef,
    sourceKeyframeIdentity: inputIdentity,
  }).intent.runEvidence;
  initializeGenerationReceipt({
    runId: generic.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    evidence: {
      intent: { state: "present", payload: referenceIntentPayload(evidence) },
    },
  });

  assert.throws(
    () => receipts.readLtxReferenceReceiptBaseline({
      runId: generic.id,
      name: "forged generic baseline",
    }),
    /render-stage.*clip|LTX.*Run|baseline authority/i,
  );
  jobs.updateJob(generic.id, {
    status: "stopped",
    finishedAt: new Date().toISOString(),
  });
});

test("an obsolete evidence epoch cannot authorize an LTX Experiment baseline", () => {
  const legacy = jobs.createRenderStageJob({
    projectId: "legacy-epoch-baseline-project",
    shotId: "legacy-epoch-baseline-shot",
    stage: "clip",
  });
  const evidence = ltxReferenceSnapshotV3({
    runId: legacy.id,
    projectId: legacy.projectId,
    shotId: legacy.shotId,
    prompt: "An obsolete evidence epoch is not current baseline authority.",
    sourceKeyframe: inputRef,
    frozenKeyframe: inputRef,
    sourceKeyframeIdentity: inputIdentity,
  }).intent.runEvidence;
  initializeGenerationReceipt({
    runId: legacy.id,
    evidenceEpoch: "generation-receipt-v0:obsolete",
    evidence: {
      intent: { state: "present", payload: referenceIntentPayload(evidence) },
    },
  });

  assert.throws(
    () => receipts.readLtxReferenceReceiptBaseline({
      runId: legacy.id,
      name: "obsolete epoch baseline",
    }),
    /evidence epoch|current.*epoch/i,
  );
  jobs.updateJob(legacy.id, {
    status: "stopped",
    finishedAt: new Date().toISOString(),
  });
});

test("a generic clip Run cannot forge exact LTX baseline authority in its receipt", () => {
  const forged = jobs.createRenderStageJob({
    projectId: "forged-envelope-project",
    shotId: "forged-envelope-shot",
    stage: "clip",
  });
  const evidence = ltxReferenceSnapshotV3({
    runId: forged.id,
    projectId: forged.projectId,
    shotId: forged.shotId,
    prompt: "Nested evidence cannot override a non-LTX intent envelope.",
    sourceKeyframe: inputRef,
    frozenKeyframe: inputRef,
    sourceKeyframeIdentity: inputIdentity,
  }).intent.runEvidence;
  initializeGenerationReceipt({
    runId: forged.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    evidence: {
      intent: {
        state: "present",
        payload: referenceIntentPayload(evidence),
      },
    },
  });

  assert.throws(
    () => receipts.readLtxReferenceReceiptBaseline({
      runId: forged.id,
      name: "forged envelope baseline",
    }),
    /exact LTX render-stage\/clip Run/i,
  );
  jobs.updateJob(forged.id, {
    status: "stopped",
    finishedAt: new Date().toISOString(),
  });
});

test("a later rewritten or tampered intent envelope cannot replace immutable baseline authority", () => {
  const tampered = createReferenceRun({
    projectId: "tampered-baseline-project",
    shotId: "tampered-baseline-shot",
    prompt: "The original LTX baseline intent remains immutable.",
    seed: 31337,
    outputPrefix: "video/tampered-baseline/reference",
  });
  const original = readGenerationReceipt(tampered.id).links.intent.latestEvent.payload;
  appendGenerationReceiptEvidence({
    runId: tampered.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "intent:forged-rewrite",
    link: "intent",
    state: "present",
    payload: { ...original, engine: "wan" },
  });

  assert.throws(
    () => receipts.readLtxReferenceReceiptBaseline({
      runId: tampered.id,
      name: "tampered intent baseline",
    }),
    /immutable.*intent|intent envelope|authoritative intent/i,
  );
  jobs.failLtxReferenceJobAdmission(
    { id: tampered.id, projectId: tampered.projectId, shotId: tampered.shotId },
    "Fixture complete.",
  );
});

test("settlement rejects v3 Run evidence that conflicts with the durable snapshot", () => {
  const conflictingSnapshot = structuredClone(run.payload.referenceSnapshot);
  conflictingSnapshot.intent.runEvidence.currentInputs.bindings.prompt =
    "A different durable prompt.";

  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      run.id,
      run.id,
      conflictingSnapshot,
    ),
    /Run evidence conflicts with its durable snapshot/i,
  );
});

test("settlement cannot downgrade a v3 receipt through a legacy snapshot shape", () => {
  const legacyShape = structuredClone(run.payload.referenceSnapshot);
  legacyShape.version = 2;
  delete legacyShape.intent;

  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      run.id,
      run.id,
      legacyShape,
    ),
    /legacy snapshot|v3 receipt|downgrade|Run row/i,
  );
});

test("preparation cross-links every declared slot and the exact frozen locator to admitted intent", async () => {
  const admitted = {
    prompt: "The admitted producer prompt remains exact.",
    referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
    seed: 4242,
    outputPrefix: "video/preparation-crosslink/reference",
  };
  const cases = [
    {
      name: "prompt",
      params: { ...admitted, prompt: "A different internally supplied prompt." },
      inputImage: inputRef,
    },
    {
      name: "reference image binding",
      params: { ...admitted, referenceImageName: "reference/another.png" },
      inputImage: inputRef,
    },
    {
      name: "seed",
      params: { ...admitted, seed: 9999 },
      inputImage: inputRef,
    },
    {
      name: "output prefix",
      params: { ...admitted, outputPrefix: "video/preparation-crosslink/other" },
      inputImage: inputRef,
    },
    {
      name: "input locator",
      params: admitted,
      inputImage: { ...inputRef, filename: "same-bytes-different-locator.png" },
    },
  ];

  for (const candidate of cases) {
    const mismatchRun = createReferenceRun({
      projectId: `preparation-${candidate.name.replaceAll(" ", "-")}-project`,
      shotId: `preparation-${candidate.name.replaceAll(" ", "-")}-shot`,
      prompt: admitted.prompt,
      seed: admitted.seed,
      outputPrefix: admitted.outputPrefix,
    });
    const mismatchedCompilation = buildLtxI2vReference(
      sourceWorkflow,
      source.rawSha256,
      candidate.params,
    );

    await assert.rejects(
      receipts.recordLtxReferencePreparation({
        runId: mismatchRun.id,
        snapshot: mismatchRun.payload.referenceSnapshot,
        source,
        compilation: mismatchedCompilation,
        inputImage: candidate.inputImage,
      }),
      /admitted intent|declared bindings/i,
      candidate.name,
    );

    const receipt = readGenerationReceipt(mismatchRun.id);
    assert.equal(receipt.links["workflow-package"].state, "not-run", candidate.name);
    assert.equal(receipt.links["declared-bindings"].state, "not-run", candidate.name);
    assert.equal(receipt.links["input-artifact"].state, "not-run", candidate.name);
  }
});

test("preparation rejects a recomputed candidate hash with an undeclared graph mutation", async () => {
  const forgedRun = createReferenceRun({
    projectId: "preparation-parity-project",
    shotId: "preparation-parity-shot",
    prompt: "Only the four declared slots may differ from the sovereign graph.",
    seed: 4242,
    outputPrefix: "video/preparation-parity/reference",
  });
  const validCompilation = buildLtxI2vReference(sourceWorkflow, source.rawSha256, {
    prompt: "Only the four declared slots may differ from the sovereign graph.",
    referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
    seed: 4242,
    outputPrefix: "video/preparation-parity/reference",
  });
  const forgedCompilation = structuredClone(validCompilation);
  forgedCompilation.workflow["1008"].inputs.text =
    "an undeclared negative-prompt mutation";
  forgedCompilation.receipt.submittedGraphSha256 = stableJsonSha256(
    forgedCompilation.workflow,
  );

  await assert.rejects(
    receipts.recordLtxReferencePreparation({
      runId: forgedRun.id,
      snapshot: forgedRun.payload.referenceSnapshot,
      source,
      compilation: forgedCompilation,
      inputImage: inputRef,
    }),
    /value differs|template|parity|declared/i,
  );

  const receipt = readGenerationReceipt(forgedRun.id);
  assert.equal(receipt.links["workflow-package"].state, "not-run");
  assert.equal(receipt.links["declared-bindings"].state, "not-run");
  assert.equal(receipt.links["submitted-graph"].state, "not-run");
  assert.equal(receipt.links["input-artifact"].state, "not-run");
});

test("a v3 receipt cannot be prepared through a legacy snapshot downgrade", async () => {
  const downgradeRun = createReferenceRun({
    projectId: "preparation-downgrade-project",
    shotId: "preparation-downgrade-shot",
    prompt: "The v3 intent remains authoritative.",
    seed: 4242,
    outputPrefix: "video/preparation-downgrade/reference",
  });
  const legacySnapshot = structuredClone(downgradeRun.payload.referenceSnapshot);
  legacySnapshot.version = 2;
  delete legacySnapshot.intent;
  const matchingCompilation = buildLtxI2vReference(sourceWorkflow, source.rawSha256, {
    prompt: "The v3 intent remains authoritative.",
    referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
    seed: 4242,
    outputPrefix: "video/preparation-downgrade/reference",
  });
  appendGenerationReceiptEvidence({
    runId: downgradeRun.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "intent:legacy-shaped-rewrite",
    link: "intent",
    state: "present",
    payload: {
      contractVersion: 1,
      projectId: downgradeRun.projectId,
      shotId: downgradeRun.shotId,
      stage: "clip",
      lane: "ltx-template-reference",
      engine: "ltx",
    },
  });

  await assert.rejects(
    receipts.recordLtxReferencePreparation({
      runId: downgradeRun.id,
      snapshot: legacySnapshot,
      source,
      compilation: matchingCompilation,
      inputImage: inputRef,
    }),
    /legacy snapshot|v3 intent|downgrade/i,
  );
  const receipt = readGenerationReceipt(downgradeRun.id);
  assert.equal(receipt.links["workflow-package"].state, "not-run");
});

test("a pre-existing v2 Run remains preparation- and settlement-readable", async () => {
  const runId = randomUUID();
  const projectId = "legacy-v2-project";
  const shotId = "legacy-v2-shot";
  const prompt = "A legacy admitted prompt remains recoverable.";
  const outputPrefix = "video/legacy-v2/reference";
  const v3Shape = ltxReferenceSnapshotV3({
    runId,
    projectId,
    shotId,
    prompt,
    seed: 4242,
    sourceKeyframe: inputRef,
    frozenKeyframe: inputRef,
    sourceKeyframeIdentity: inputIdentity,
    admissionState: ltxAdmissionState(),
    outputPrefix,
  });
  const { intent: _intent, ...legacySnapshot } = structuredClone(v3Shape);
  legacySnapshot.version = 2;
  const at = "2026-07-13T20:00:00.000Z";
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at, started_at
     ) VALUES (?, 'render-stage', 'gpu', 'running', ?, ?, 'clip', ?, '{}', ?, ?, ?)`,
  ).run(
    runId,
    projectId,
    shotId,
    JSON.stringify({ lane: "ltx-template-reference", referenceSnapshot: legacySnapshot }),
    at,
    at,
    at,
  );
  initializeGenerationReceipt({
    runId,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    evidence: {
      intent: {
        state: "present",
        payload: {
          contractVersion: 1,
          projectId,
          shotId,
          stage: "clip",
          lane: "ltx-template-reference",
          engine: "ltx",
          prompt,
          seed: 4242,
        },
      },
      "workflow-package": { state: "not-run" },
      "declared-bindings": { state: "not-run" },
      "input-artifact": { state: "not-run" },
    },
  });
  const legacyCompilation = buildLtxI2vReference(
    sourceWorkflow,
    source.rawSha256,
    {
      prompt,
      negativePrompt: "",
      referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
      seed: 4242,
      outputPrefix,
    },
    legacySnapshot.timeline,
  );
  await receipts.recordLtxReferencePreparation({
    runId,
    snapshot: legacySnapshot,
    source,
    compilation: legacyCompilation,
    inputImage: inputRef,
  });
  receipts.recordLtxReferenceSubmittedGraph({
    runId,
    promptId: runId,
    workflow: legacyCompilation.workflow,
    modelVerification,
  });

  const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(
    runId,
    runId,
    legacySnapshot,
  );
  assert.equal(checkpoint.acceptedGraphSha256, legacyCompilation.receipt.submittedGraphSha256);
  assert.equal(checkpoint.executed.state, "pending");
  assert.equal(checkpoint.output.state, "pending");
});

/*
 * A RECEIPT KEEPS THE PROVENANCE IT WAS PREPARED WITH (2026-11-23). The catalog's ltx25-i2v label was corrected from
 * "ZeroBandwidth repository artifact" to the Lightricks workflow it was converted from. Every Run prepared before
 * that froze the old label into its receipt. Settlement reads a receipt by its bytes and graphs, so such a Run must
 * still settle, and its receipt must still say what the catalog said the day it was prepared, never the live label.
 */
test("a Run prepared under the catalog's earlier ltx25-i2v label still settles and keeps that label", async () => {
  const earlierProvenance = Object.freeze({
    label: "ZeroBandwidth repository artifact",
    verification: "repository-pinned",
    upstreamUrl: null,
    upstreamRevision: null,
  });
  assert.notDeepEqual(source.manifest.sourceProvenance, earlierProvenance, "the live catalog has moved on from the earlier label");
  const prompt = "Prepared before the catalog named this graph's upstream.";
  const outputPrefix = "video/earlier-provenance/reference";
  const earlierRun = createReferenceRun({
    projectId: "earlier-provenance-project",
    shotId: "earlier-provenance-shot",
    prompt,
    seed: 4242,
    outputPrefix,
  });
  const earlierCompilation = buildLtxReference(
    sourceWorkflow,
    source.rawSha256,
    {
      prompt,
      negativePrompt: "",
      referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
      seed: 4242,
      outputPrefix,
    },
    {
      width: fixtureDims.width,
      height: fixtureDims.height,
      fps: fixtureTimeline.fps,
      durationSeconds: fixtureTimeline.requestedDurationSeconds,
    },
  );
  await receipts.recordLtxReferencePreparation({
    runId: earlierRun.id,
    snapshot: earlierRun.payload.referenceSnapshot,
    source: { ...source, manifest: { ...source.manifest, sourceProvenance: earlierProvenance } },
    compilation: earlierCompilation,
    inputImage: inputRef,
  });
  receipts.recordLtxReferenceSubmittedGraph({
    runId: earlierRun.id,
    promptId: earlierRun.id,
    workflow: earlierCompilation.workflow,
    modelVerification,
  });

  const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(
    earlierRun.id,
    earlierRun.id,
    earlierRun.payload.referenceSnapshot,
  );
  assert.equal(checkpoint.acceptedGraphSha256, earlierCompilation.receipt.submittedGraphSha256);
  const prepared = readGenerationReceipt(earlierRun.id).links["workflow-package"].latestEvent.payload;
  assert.deepEqual(prepared.sourceProvenance, earlierProvenance, "the receipt keeps the label it was prepared with");
  assert.equal(prepared.revisionId, `ltx25-i2v@sha256:${source.rawSha256}`, "the revision identity never depended on the label");
});

test("a historical pre-manifest receipt remains readable but cannot acquire verification retroactively", () => {
  const historicalRun = createReferenceRun({
    projectId: "historical-pre-manifest-project",
    shotId: "historical-pre-manifest-shot",
    prompt: "Historical execution evidence remains historical.",
    seed: 4242,
    outputPrefix: "video/historical-pre-manifest/reference",
  });
  const historicalCompilation = buildLtxI2vReference(
    sourceWorkflow,
    source.rawSha256,
    {
      prompt: "Historical execution evidence remains historical.",
      referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
      seed: 4242,
      outputPrefix: "video/historical-pre-manifest/reference",
    },
  );
  appendManualPreparation(historicalRun, historicalCompilation);
  receipts.recordLtxReferenceSubmittedGraph({
    runId: historicalRun.id,
    promptId: historicalRun.id,
    workflow: historicalCompilation.workflow,
  });

  const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(
    historicalRun.id,
    historicalRun.id,
    historicalRun.payload.referenceSnapshot,
  );
  assert.equal(checkpoint.modelManifest, null);
  assert.equal(checkpoint.modelVerification, null);

  const forgedRun = createReferenceRun({
    projectId: "historical-retroactive-project",
    shotId: "historical-retroactive-shot",
    prompt: "Historical evidence cannot be upgraded after the fact.",
    seed: 4242,
    outputPrefix: "video/historical-retroactive/reference",
  });
  const forgedCompilation = buildLtxI2vReference(
    sourceWorkflow,
    source.rawSha256,
    {
      prompt: "Historical evidence cannot be upgraded after the fact.",
      referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
      seed: 4242,
      outputPrefix: "video/historical-retroactive/reference",
    },
  );
  appendManualPreparation(forgedRun, forgedCompilation);
  assert.throws(
    () => receipts.recordLtxReferenceSubmittedGraph({
      runId: forgedRun.id,
      promptId: forgedRun.id,
      workflow: forgedCompilation.workflow,
      modelVerification,
    }),
    /cannot acquire model verification retroactively/i,
  );
});

test("settlement rejects a workflow package event appended after accepted preparation", async () => {
  const rewrittenRun = createReferenceRun({
    projectId: "settlement-package-rewrite-project",
    shotId: "settlement-package-rewrite-shot",
    prompt: "The originally prepared package remains authoritative.",
    seed: 4242,
    outputPrefix: "video/settlement-package-rewrite/reference",
  });
  const rewrittenCompilation = buildLtxI2vReference(
    sourceWorkflow,
    source.rawSha256,
    {
      prompt: "The originally prepared package remains authoritative.",
      referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
      seed: 4242,
      outputPrefix: "video/settlement-package-rewrite/reference",
    },
  );
  await receipts.recordLtxReferencePreparation({
    runId: rewrittenRun.id,
    snapshot: rewrittenRun.payload.referenceSnapshot,
    source,
    compilation: rewrittenCompilation,
    inputImage: inputRef,
  });
  receipts.recordLtxReferenceSubmittedGraph({
    runId: rewrittenRun.id,
    promptId: rewrittenRun.id,
    workflow: rewrittenCompilation.workflow,
    modelVerification,
  });
  const preparedPackage = readGenerationReceipt(rewrittenRun.id)
    .links["workflow-package"].latestEvent.payload;
  appendGenerationReceiptEvidence({
    runId: rewrittenRun.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "workflow-package:post-accept-rewrite",
    link: "workflow-package",
    state: "present",
    payload: {
      ...preparedPackage,
      sourceGraphSha256: "f".repeat(64),
    },
  });

  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      rewrittenRun.id,
      rewrittenRun.id,
      rewrittenRun.payload.referenceSnapshot,
    ),
    /workflow.package|rewritten|unique|prepared|contradictory|immutable history/i,
  );
});

test("settlement rejects a locally valid preparation chain that conflicts with admitted intent", () => {
  const corruptRun = createReferenceRun({
    projectId: "settlement-crosslink-project",
    shotId: "settlement-crosslink-shot",
    prompt: "The admitted intent prompt.",
    seed: 4242,
    outputPrefix: "video/settlement-crosslink/reference",
  });
  const conflictingCompilation = buildLtxI2vReference(
    sourceWorkflow,
    source.rawSha256,
    {
      prompt: "A conflicting but internally self-consistent prompt.",
      referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
      seed: 4242,
      outputPrefix: "video/settlement-crosslink/reference",
    },
  );
  const append = (eventKey, link, state, payload) => appendGenerationReceiptEvidence({
    runId: corruptRun.id,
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
    slots: conflictingCompilation.receipt.slots,
  });
  append("submitted-graph:candidate-prepared", "submitted-graph", "not-run", {
    reason: "Candidate graph compiled, but ComfyUI has not accepted /prompt.",
    candidateGraphSha256: conflictingCompilation.receipt.submittedGraphSha256,
    candidateGraph: conflictingCompilation.workflow,
  });
  append("input-artifact:prepared", "input-artifact", "present", {
    contractVersion: 1,
    artifactId: `sha256:${inputIdentity.sha256}`,
    sha256: inputIdentity.sha256,
    byteLength: inputIdentity.byteLength,
    mediaKind: "image",
    locator: inputRef,
  });
  receipts.recordLtxReferenceSubmittedGraph({
    runId: corruptRun.id,
    promptId: corruptRun.id,
    workflow: conflictingCompilation.workflow,
  });

  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      corruptRun.id,
      corruptRun.id,
      corruptRun.payload.referenceSnapshot,
    ),
    /admitted intent|declared bindings/i,
  );
});

test("settlement independently rejects a self-consistent graph with an undeclared mutation", () => {
  const forgedRun = createReferenceRun({
    projectId: "settlement-parity-project",
    shotId: "settlement-parity-shot",
    prompt: "The sovereign graph remains exact at settlement.",
    seed: 4242,
    outputPrefix: "video/settlement-parity/reference",
  });
  const forgedCompilation = buildLtxI2vReference(sourceWorkflow, source.rawSha256, {
    prompt: "The sovereign graph remains exact at settlement.",
    referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
    seed: 4242,
    outputPrefix: "video/settlement-parity/reference",
  });
  forgedCompilation.workflow["1008"].inputs.text =
    "an undeclared mutation hidden behind recomputed hashes";
  forgedCompilation.receipt.submittedGraphSha256 = stableJsonSha256(
    forgedCompilation.workflow,
  );
  appendManualPreparation(forgedRun, forgedCompilation);
  receipts.recordLtxReferenceSubmittedGraph({
    runId: forgedRun.id,
    promptId: forgedRun.id,
    workflow: forgedCompilation.workflow,
  });

  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      forgedRun.id,
      forgedRun.id,
      forgedRun.payload.referenceSnapshot,
    ),
    /parity|sovereign|declared|value differs|source graph/i,
  );
});

test("canonical preparation cannot hide earlier package, binding, or graph evidence", async (t) => {
  for (const link of ["workflow-package", "declared-bindings", "submitted-graph"]) {
    await t.test(link, async () => {
      const prompt = `Immutable ${link} history remains complete.`;
      const outputPrefix = `video/history-${link}/reference`;
      const historyRun = createReferenceRun({
        projectId: `history-${link}-project`,
        shotId: `history-${link}-shot`,
        prompt,
        seed: 4242,
        outputPrefix,
      });
      const historyCompilation = buildLtxI2vReference(
        sourceWorkflow,
        source.rawSha256,
        {
          prompt,
          referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
          seed: 4242,
          outputPrefix,
        },
      );
      const eventKey = `${link}:contradiction-before-canonical`;
      const evidence = link === "workflow-package"
        ? {
            state: "present",
            payload: {
              contractVersion: 1,
              packageId: source.manifest.id,
              revisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
              rawSourceSha256: source.rawSha256,
              sourceGraphSha256: "f".repeat(64),
            },
          }
        : link === "declared-bindings"
          ? {
              state: "present",
              payload: {
                contractVersion: 1,
                slots: historyCompilation.receipt.slots,
              },
            }
          : {
              state: "present",
              payload: {
                contractVersion: 1,
                graphSha256: historyCompilation.receipt.submittedGraphSha256,
                graph: historyCompilation.workflow,
              },
            };
      appendGenerationReceiptEvidence({
        runId: historyRun.id,
        evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
        eventKey,
        link,
        state: evidence.state,
        payload: evidence.payload,
      });
      await receipts.recordLtxReferencePreparation({
        runId: historyRun.id,
        snapshot: historyRun.payload.referenceSnapshot,
        source,
        compilation: historyCompilation,
        inputImage: inputRef,
      });
      receipts.recordLtxReferenceSubmittedGraph({
        runId: historyRun.id,
        promptId: historyRun.id,
        workflow: historyCompilation.workflow,
        modelVerification,
      });

      assert.throws(
        () => receipts.readLtxReferenceSubmissionReplayCheckpoint(
          historyRun.id,
          historyRun.id,
          historyRun.payload.referenceSnapshot,
        ),
        /contradictory|immutable history|rewritten|corrupt/i,
      );
      assert.throws(
        () => receipts.readLtxReferenceSettlementCheckpoint(
          historyRun.id,
          historyRun.id,
          historyRun.payload.referenceSnapshot,
        ),
        /contradictory|immutable history|rewritten|corrupt/i,
      );
    });
  }
});

test("a later frozen-input integrity failure becomes idempotent append-only receipt evidence", async () => {
  const failedRun = createReferenceRun({
    projectId: "input-integrity-project",
    shotId: "input-integrity-shot",
    prompt: "Frozen input integrity fixture.",
    seed: 4242,
    outputPrefix: "video/input-integrity/reference",
  });
  const failedCompilation = buildLtxI2vReference(sourceWorkflow, source.rawSha256, {
    prompt: "Frozen input integrity fixture.",
    referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
    seed: 4242,
    outputPrefix: "video/input-integrity/reference",
  });
  await receipts.recordLtxReferencePreparation({
    runId: failedRun.id,
    snapshot: failedRun.payload.referenceSnapshot,
    source,
    compilation: failedCompilation,
    inputImage: inputRef,
  });
  const error = new LtxReferenceArtifactIntegrityError({
    message: "Frozen bytes changed.",
    expected: inputIdentity,
    observed: { sha256: "b".repeat(64), byteLength: inputBytes.length },
    ref: inputRef,
  });
  receipts.recordLtxReferenceInputIntegrityFailure({ runId: failedRun.id, error });
  receipts.recordLtxReferenceInputIntegrityFailure({ runId: failedRun.id, error });

  const receipt = readGenerationReceipt(failedRun.id);
  assert.equal(receipt.status, "available");
  assert.equal(receipt.links["input-artifact"].state, "failed");
  assert.deepEqual(receipt.links["input-artifact"].latestEvent.payload, {
    reason: "The frozen LTX input failed its enqueue-time identity check.",
    evidence: {
      locator: inputRef,
      expected: inputIdentity,
      observed: { sha256: "b".repeat(64), byteLength: inputBytes.length },
      observation: "identity-mismatch",
    },
  });
  assert.equal(
    receipt.history.filter((event) =>
      event.eventKey.startsWith("input-artifact:integrity-failure:"),
    ).length,
    1,
  );
  assert.equal(
    receipt.history.some((event) =>
      event.eventKey === "input-artifact:prepared" && event.state === "present",
    ),
    true,
    "the ledger must retain the earlier preparation observation",
  );
});

test("later link events cannot hide terminal input, execution, or output failures", async () => {
  const prepareAcceptedRun = async (label) => {
    const prompt = `Terminal ${label} failure remains authoritative.`;
    const outputPrefix = `video/terminal-${label}-failure/reference`;
    const preparedRun = createReferenceRun({
      projectId: `terminal-${label}-failure-project`,
      shotId: `terminal-${label}-failure-shot`,
      prompt,
      seed: 4242,
      outputPrefix,
    });
    const preparedCompilation = buildLtxI2vReference(
      sourceWorkflow,
      source.rawSha256,
      {
        prompt,
        referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
        seed: 4242,
        outputPrefix,
      },
    );
    await receipts.recordLtxReferencePreparation({
      runId: preparedRun.id,
      snapshot: preparedRun.payload.referenceSnapshot,
      source,
      compilation: preparedCompilation,
      inputImage: inputRef,
    });
    receipts.recordLtxReferenceSubmittedGraph({
      runId: preparedRun.id,
      promptId: preparedRun.id,
      workflow: preparedCompilation.workflow,
      modelVerification,
    });
    return { preparedRun, preparedCompilation };
  };

  const inputCase = await prepareAcceptedRun("input");
  const preparedInput = readGenerationReceipt(inputCase.preparedRun.id)
    .history.find((event) => event.eventKey === "input-artifact:prepared").payload;
  receipts.recordLtxReferenceInputIntegrityFailure({
    runId: inputCase.preparedRun.id,
    error: new LtxReferenceArtifactIntegrityError({
      message: "Frozen bytes changed.",
      expected: inputIdentity,
      observed: { sha256: "b".repeat(64), byteLength: inputBytes.length },
      ref: inputRef,
    }),
  });
  appendGenerationReceiptEvidence({
    runId: inputCase.preparedRun.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "input-artifact:forged-resurrection",
    link: "input-artifact",
    state: "present",
    payload: preparedInput,
  });
  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      inputCase.preparedRun.id,
      inputCase.preparedRun.id,
      inputCase.preparedRun.payload.referenceSnapshot,
    ),
    /terminal|integrity|rewritten|corrupt/i,
  );

  const executionCase = await prepareAcceptedRun("execution");
  receipts.recordLtxReferenceExecutionFailure({
    runId: executionCase.preparedRun.id,
    promptId: executionCase.preparedRun.id,
    evidence: {
      status: "executed-mismatch",
      ok: false,
      message: "The executed graph changed.",
    },
  });
  appendGenerationReceiptEvidence({
    runId: executionCase.preparedRun.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "executed-graph:forged-resurrection",
    link: "executed-graph",
    state: "present",
    payload: {
      contractVersion: 1,
      promptId: executionCase.preparedRun.id,
      graphSha256: executionCase.preparedCompilation.receipt.submittedGraphSha256,
      graph: executionCase.preparedCompilation.workflow,
      parity: { status: "verified", ok: true },
    },
  });
  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      executionCase.preparedRun.id,
      executionCase.preparedRun.id,
      executionCase.preparedRun.payload.referenceSnapshot,
    ),
    /terminal|rewritten|corrupt/i,
  );

  const outputCase = await prepareAcceptedRun("output");
  receipts.recordLtxReferenceOutputFailure({
    runId: outputCase.preparedRun.id,
    reason: "The candidate was not a valid video.",
    output: candidateRef,
  });
  appendGenerationReceiptEvidence({
    runId: outputCase.preparedRun.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "output-artifact:forged-resurrection",
    link: "output-artifact",
    state: "present",
    payload: {
      contractVersion: 1,
      artifactId: `sha256:${outputIdentity.sha256}`,
      sha256: outputIdentity.sha256,
      byteLength: outputIdentity.byteLength,
      mediaKind: "video",
      locator: candidateRef,
    },
  });
  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      outputCase.preparedRun.id,
      outputCase.preparedRun.id,
      outputCase.preparedRun.payload.referenceSnapshot,
    ),
    /terminal|rewritten|corrupt/i,
  );
});

test("guarded output-keyframe promotion is deterministic across pre-submit crash retries", async () => {
  const outputKeyframe = {
    filename: "source-keyframe.png",
    subfolder: "keyframes",
    type: "output",
  };
  const outputKeyframeBytes = Buffer.from("source keyframe retry bytes\n", "utf8");
  await fs.mkdir(path.join(outputDir, outputKeyframe.subfolder), { recursive: true });
  await fs.writeFile(
    path.join(outputDir, outputKeyframe.subfolder, outputKeyframe.filename),
    outputKeyframeBytes,
  );

  const stem = `ltx_reference_${run.id}`;
  const first = await promoteToInput(outputKeyframe, stem);
  const replay = await promoteToInput(outputKeyframe, stem);
  assert.equal(first, `${stem}.png`);
  assert.equal(replay, first);
  assert.deepEqual(await fs.readFile(path.join(inputDir, first)), outputKeyframeBytes);
});

test("a prepared candidate remains explicitly not-run when ComfyUI never accepts it", async () => {
  const rejectedRun = createReferenceRun({
    projectId: "prompt-rejection-project",
    shotId: "prompt-rejection-shot",
    prompt: "Raw user prompt; no intermediary rewrite.",
    negativePrompt: "",
    seed: 4242,
    outputPrefix: "video/receipt-project/reference",
  });
  await receipts.recordLtxReferencePreparation({
    runId: rejectedRun.id,
    snapshot: rejectedRun.payload.referenceSnapshot,
    source,
    compilation,
    inputImage: inputRef,
  });

  const submitted = readGenerationReceipt(rejectedRun.id).links["submitted-graph"];
  assert.equal(submitted.state, "not-run");
  assert.equal(submitted.latestEvent.eventKey, "submitted-graph:candidate-prepared");
  assert.equal(
    submitted.latestEvent.payload.candidateGraphSha256,
    compilation.receipt.submittedGraphSha256,
  );
  assert.equal(
    stableJsonSha256(submitted.latestEvent.payload.candidateGraph),
    compilation.receipt.submittedGraphSha256,
  );
  jobs.failLtxReferenceJobAdmission(
    { id: rejectedRun.id, projectId: rejectedRun.projectId, shotId: rejectedRun.shotId },
    "ComfyUI rejected the workflow.",
  );
});

test("output authority requires the exact accepted and verified executed graph", async () => {
  const outputRun = createReferenceRun({
    projectId: "premature-output-project",
    shotId: "premature-output-shot",
    prompt: "Output cannot precede verified execution.",
    seed: 4242,
    outputPrefix: "video/premature-output/reference",
  });
  const outputCompilation = buildLtxI2vReference(sourceWorkflow, source.rawSha256, {
    prompt: "Output cannot precede verified execution.",
    referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
    seed: 4242,
    outputPrefix: "video/premature-output/reference",
  });
  await receipts.recordLtxReferencePreparation({
    runId: outputRun.id,
    snapshot: outputRun.payload.referenceSnapshot,
    source,
    compilation: outputCompilation,
    inputImage: inputRef,
  });
  receipts.recordLtxReferenceSubmittedGraph({
    runId: outputRun.id,
    promptId: outputRun.id,
    workflow: outputCompilation.workflow,
    modelVerification,
  });

  await assert.rejects(
    receipts.recordLtxReferenceOutput({
      runId: outputRun.id,
      output: candidateRef,
      durationSeconds: 5.04,
      mediaKind: "video",
    }),
    /executed|execution|terminal/i,
  );
  assert.equal(
    readGenerationReceipt(outputRun.id).links["output-artifact"].state,
    "not-run",
  );

  receipts.recordLtxReferenceExecutedGraph({
    runId: outputRun.id,
    promptId: outputRun.id,
    workflow: outputCompilation.workflow,
    parityEvidence: { status: "verified", ok: true },
  });
  await assert.doesNotReject(receipts.recordLtxReferenceOutput({
    runId: outputRun.id,
    output: candidateRef,
    durationSeconds: 5.04,
    mediaKind: "video",
  }));
});

test("settlement duration authority cannot be replaced by a later measurement event", () => {
  const receipt = readGenerationReceipt(run.id);
  const mediaProbe = receipt.history.find(
    (event) => event.eventKey === "measurements:media-probe",
  );
  const forged = structuredClone(mediaProbe.payload);
  forged.measurements[0].value = 999;
  appendGenerationReceiptEvidence({
    runId: run.id,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "measurements:forged-duration-rewrite",
    link: "measurements",
    state: "present",
    payload: forged,
  });

  assert.throws(
    () => receipts.readLtxReferenceSettlementCheckpoint(
      run.id,
      run.id,
      run.payload.referenceSnapshot,
    ),
    /measurement|media probe|rewritten|corrupt/i,
  );
});

test("settlement duration authority pins one exact instrument and version", async (t) => {
  const settleWithMeasurements = async (label, measurements) => {
    const prompt = `Duration authority ${label}.`;
    const outputPrefix = `video/duration-${label}/reference`;
    const durationRun = createReferenceRun({
      projectId: `duration-${label}-project`,
      shotId: `duration-${label}-shot`,
      prompt,
      seed: 4242,
      outputPrefix,
    });
    const durationCompilation = buildLtxI2vReference(
      sourceWorkflow,
      source.rawSha256,
      {
        prompt,
        referenceImageName: `${inputRef.subfolder}/${inputRef.filename}`,
        seed: 4242,
        outputPrefix,
      },
    );
    await receipts.recordLtxReferencePreparation({
      runId: durationRun.id,
      snapshot: durationRun.payload.referenceSnapshot,
      source,
      compilation: durationCompilation,
      inputImage: inputRef,
    });
    receipts.recordLtxReferenceSubmittedGraph({
      runId: durationRun.id,
      promptId: durationRun.id,
      workflow: durationCompilation.workflow,
      modelVerification,
    });
    receipts.recordLtxReferenceExecutedGraph({
      runId: durationRun.id,
      promptId: durationRun.id,
      workflow: durationCompilation.workflow,
      parityEvidence: { status: "verified", ok: true },
    });
    appendGenerationReceiptEvidence({
      runId: durationRun.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
      eventKey: "output-artifact:terminal",
      link: "output-artifact",
      state: "present",
      payload: {
        contractVersion: 1,
        artifactId: `sha256:${outputIdentity.sha256}`,
        sha256: outputIdentity.sha256,
        byteLength: outputIdentity.byteLength,
        mediaKind: "video",
        locator: candidateRef,
      },
    });
    appendGenerationReceiptEvidence({
      runId: durationRun.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
      eventKey: "measurements:media-probe",
      link: "measurements",
      state: "present",
      payload: {
        contractVersion: 1,
        artifactSha256: outputIdentity.sha256,
        measurements,
      },
    });
    return { durationRun };
  };

  await t.test("wrong instrument", async () => {
    const { durationRun } = await settleWithMeasurements("wrong-instrument", [{
      instrument: { id: "untrusted-duration", version: "1" },
      name: "durationSeconds",
      value: 5.04,
      visibilityLimits: null,
    }]);
    assert.throws(
      () => receipts.readLtxReferenceSettlementCheckpoint(
        durationRun.id,
        durationRun.id,
        durationRun.payload.referenceSnapshot,
      ),
      /duration|media probe|measurement|instrument/i,
    );
  });

  await t.test("duplicate duration", async () => {
    const duration = {
      instrument: { id: "ffmpeg-decoded-video-duration", version: "1" },
      name: "durationSeconds",
      value: 5.04,
      visibilityLimits: null,
    };
    const { durationRun } = await settleWithMeasurements(
      "duplicate-duration",
      [duration, structuredClone(duration)],
    );
    assert.throws(
      () => receipts.readLtxReferenceSettlementCheckpoint(
        durationRun.id,
        durationRun.id,
        durationRun.payload.referenceSnapshot,
      ),
      /duration|media probe|measurement|duplicate/i,
    );
  });
});

test("a human verdict rejects any file other than the exact output bytes bound to the Run", async () => {
  await assert.rejects(
    receipts.recordLtxReferenceHumanVerdict({
      runId: run.id,
      output: staleRef,
      verdict: "approved",
    }),
    /does not match.*output SHA-256/i,
  );
  assert.equal(readGenerationReceipt(run.id).links["human-verdict"].state, "not-run");

  await receipts.recordLtxReferenceHumanVerdict({
    runId: run.id,
    output: candidateRef,
    verdict: "approved",
  });
  const verdict = readGenerationReceipt(run.id).links["human-verdict"];
  assert.equal(verdict.state, "present");
  assert.equal(verdict.latestEvent.payload.artifactSha256, sha256(candidateBytes));
  assert.equal(verdict.latestEvent.payload.verdict, "approved");
});

test("same-locator byte tampering blocks a verdict while exact-byte restoration stays idempotent", async () => {
  await fs.writeFile(
    path.join(outputDir, candidateRef.subfolder, candidateRef.filename),
    "tampered after receipt",
  );
  await assert.rejects(
    receipts.recordLtxReferenceHumanVerdict({
      runId: run.id,
      output: candidateRef,
      verdict: "approved",
    }),
    /does not match.*output SHA-256/i,
  );

  await fs.writeFile(
    path.join(outputDir, candidateRef.subfolder, candidateRef.filename),
    candidateBytes,
  );
  await assert.doesNotReject(receipts.recordLtxReferenceHumanVerdict({
    runId: run.id,
    output: candidateRef,
    verdict: "approved",
  }));
  const events = readGenerationReceipt(run.id).history.filter((event) =>
    event.eventKey === "human-verdict:approved",
  );
  assert.equal(events.length, 1, "an approval retry cannot duplicate the immutable verdict");
});

test("failed output validation is explicit receipt evidence rather than an ambiguous not-run link", () => {
  const failedRun = createReferenceRun({
    projectId: "output-failure-project",
    shotId: "output-failure-shot",
    prompt: "A failed execution fixture",
    seed: 7,
    outputPrefix: "video/failed-execution/reference",
  });
  receipts.recordLtxReferenceOutputFailure({
    runId: failedRun.id,
    reason: "The candidate was not a valid video.",
    output: staleRef,
  });

  const output = readGenerationReceipt(failedRun.id).links["output-artifact"];
  assert.equal(output.state, "failed");
  assert.equal(output.latestEvent.eventKey, "output-artifact:terminal");
  assert.equal(output.latestEvent.payload.reason, "The candidate was not a valid video.");
  assert.deepEqual(output.latestEvent.payload.locator, staleRef);
});

test("failed executed-graph evidence also ignores verifier observation time on replay", () => {
  const failedRun = createReferenceRun({
    projectId: "execution-failure-project",
    shotId: "execution-failure-shot",
    prompt: "A failed output fixture",
    seed: 8,
    outputPrefix: "video/failed-output/reference",
  });
  for (const checkedAt of [
    "2026-07-13T21:00:00.000Z",
    "2026-07-13T21:05:00.000Z",
  ]) {
    receipts.recordLtxReferenceExecutionFailure({
      runId: failedRun.id,
      promptId: failedRun.id,
      evidence: {
        status: "executed-mismatch",
        ok: false,
        checkedAt,
        message: "The executed graph changed.",
      },
    });
  }

  const receipt = readGenerationReceipt(failedRun.id);
  const executed = receipt.links["executed-graph"];
  assert.equal(executed.state, "failed");
  assert.equal(Object.hasOwn(executed.latestEvent.payload.evidence, "checkedAt"), false);
  assert.equal(
    receipt.history.filter((event) => event.eventKey === "executed-graph:terminal").length,
    1,
  );
});
