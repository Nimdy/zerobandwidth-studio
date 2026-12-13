import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  initializeLtxReferenceReceipt,
  ltxReferenceSnapshotV3,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-ltx-semantic-receipts-"));
const outputDir = path.join(tmp, "comfy-output");
const inputDir = path.join(tmp, "comfy-input");
const fakePython = path.join(tmp, "semantic-python.mjs");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.COMFY_OUTPUT_DIR = outputDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COCKPIT_PYTHON = fakePython;

await fs.writeFile(
  fakePython,
  `#!/usr/bin/env node
const target = process.argv[2] ?? "";
const mode = process.env.ZB_SEMANTIC_RECEIPT_FAKE ?? "complete";
if (target.endsWith("inspect_clip.py") && mode === "motion-fail") {
  console.log(JSON.stringify({ ok: false, error: "motion decoder unavailable" }));
} else if (target.endsWith("inspect_clip.py")) {
  console.log(JSON.stringify({
    ok: true, frames: 121, fps: 24, seconds: 5.04, width: 960, height: 544,
    motionMean: 4.5, faceMotionMean: 3.25, perSecondMotion: [4.1, 4.9],
    deadSeconds: 0, maxJumps: [{ frame: 12, sec: 0.5, diff: 9.2 }],
    colorSpread: 6.2, colorJumpMax: 3.1,
  }));
} else {
  console.log(JSON.stringify({ ok: false, error: "unexpected semantic instrument" }));
  process.exitCode = 1;
}
`,
  "utf8",
);
await fs.chmod(fakePython, 0o755);

const { cockpitDb } = await import("@/lib/server/sqlite");
const receipts = await import("@/lib/receipts/ltx-reference");
const { readWorkflowCatalogSource } = await import("@/lib/comfy/workflow-catalog");
const { buildLtxReference } = await import("@/lib/comfy/ltx-reference-lane");
const { LTX25_I2V_MODEL_MANIFEST } = await import("@/lib/comfy/ltx25-i2v-package");
const { ltxClipDims } = await import("@/lib/comfy/clip-dims");
const { LTX_LEAN_DEFAULTS } = await import("@/lib/comfy/pipeline-controls");
const { appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const {
  claimLtxSlot,
  ltxSlotSnapshot,
} = await import("@/lib/comfy/ltx-lock");
const {
  runLtxReferenceSemanticMeasurementPass,
} = await import("@/lib/receipts/ltx-reference-measurement-server");

const db = cockpitDb();
const source = await readWorkflowCatalogSource("ltx25-i2v");
const durationSeconds = 6;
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

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const testQueueSafety = async () => ({ safe: true });

async function createOutputBoundRun({
  runId,
  shotId,
  outputName,
  bytes,
  frozenBytes = Buffer.from("default semantic frozen image bytes\n", "utf8"),
}) {
  const at = "2026-07-13T22:00:00.000Z";
  const sourceKeyframe = {
    filename: `semantic-source-${runId}.png`,
    subfolder: "reference",
    type: "input",
  };
  const sourceKeyframeIdentity = {
    sha256: sha256(frozenBytes),
    byteLength: frozenBytes.byteLength,
  };
  await fs.mkdir(path.join(inputDir, sourceKeyframe.subfolder), { recursive: true });
  await fs.writeFile(
    path.join(inputDir, sourceKeyframe.subfolder, sourceKeyframe.filename),
    frozenBytes,
  );
  const snapshot = ltxReferenceSnapshotV3({
    runId,
    projectId: "semantic-project",
    shotId,
    prompt: "A receipt lifecycle fixture.",
    seed: 4242,
    sourceKeyframe,
    frozenKeyframe: sourceKeyframe,
    sourceKeyframeIdentity,
    timeline: {
      width: 1920,
      height: 1080,
      fps: 24,
      requestedDurationSeconds: durationSeconds,
    },
  });
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at, started_at
     ) VALUES (?, 'render-stage', 'gpu', 'admitting', 'semantic-project', ?, 'clip',
               ?, '{}', ?, ?, ?)`,
  ).run(
    runId,
    shotId,
    JSON.stringify({
      stage: "clip",
      sourceSeed: snapshot.seed,
      skipFree: false,
      lane: "ltx-template-reference",
      referenceSnapshot: snapshot,
    }),
    at,
    at,
    at,
  );

  initializeLtxReferenceReceipt(receipts, snapshot)({
    id: runId,
    projectId: "semantic-project",
    shotId,
  });
  // Mirror expectedReferenceSlots exactly: the receipt reconstructs geometry
  // from the admitted snapshot, so the fixture must bind the same eight values.
  const dims = ltxClipDims(
    snapshot.timeline.width,
    snapshot.timeline.height,
    snapshot.timeline.targetPixels ?? LTX_LEAN_DEFAULTS.targetPixels,
  );
  const compilation = buildLtxReference(
    source.parsed,
    source.rawSha256,
    {
      prompt: snapshot.rawPrompt,
      negativePrompt: snapshot.negativePrompt ?? "",
      referenceImageName: `${sourceKeyframe.subfolder}/${sourceKeyframe.filename}`,
      seed: snapshot.seed,
      outputPrefix: snapshot.outputPrefix,
    },
    {
      width: dims.width,
      height: dims.height,
      fps: snapshot.timeline.fps,
      durationSeconds: snapshot.timeline.requestedDurationSeconds,
    },
  );
  await receipts.recordLtxReferencePreparation({
    runId,
    snapshot,
    source,
    compilation,
    inputImage: sourceKeyframe,
  });
  receipts.recordLtxReferenceSubmittedGraph({
    runId,
    promptId: runId,
    workflow: compilation.workflow,
    modelVerification,
  });
  receipts.recordLtxReferenceExecutedGraph({
    runId,
    promptId: runId,
    workflow: compilation.workflow,
    parityEvidence: { status: "verified", ok: true },
  });
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'running', updated_at = ? WHERE id = ?",
  ).run(at, runId);

  const output = {
    filename: outputName,
    subfolder: "video/semantic",
    type: "output",
  };
  await fs.mkdir(path.join(outputDir, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, output.subfolder, output.filename), bytes);
  const identity = await receipts.recordLtxReferenceOutput({
    runId,
    output,
    durationSeconds,
    mediaKind: "video",
  });
  assert.equal(identity.sha256, sha256(bytes));
  return { runId, artifactSha256: identity.sha256, sourceKeyframe };
}

function succeedRun(runId) {
  const at = "2026-07-13T22:05:00.000Z";
  const result = db.prepare(
    `UPDATE cockpit_jobs
     SET status = 'succeeded', finished_at = ?, updated_at = ?
     WHERE id = ? AND status = 'running'`,
  ).run(at, at, runId);
  assert.equal(result.changes, 1);
}

function eventsWithKey(receipt, eventKey) {
  return receipt.history.filter((event) => event.eventKey === eventKey);
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.COMFY_OUTPUT_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COCKPIT_PYTHON;
  delete process.env.ZB_SEMANTIC_RECEIPT_FAKE;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("semantic completion is output-bound, post-success, advisory, and idempotent", async () => {
  const run = await createOutputBoundRun({
    runId: randomUUID(),
    shotId: "semantic-complete-shot",
    outputName: "complete.mp4",
    bytes: Buffer.from("exact complete candidate bytes\n", "utf8"),
  });
  const wrongArtifactSha256 = "f".repeat(64);
  const request = {
    runId: run.runId,
    artifactSha256: run.artifactSha256,
    durationSeconds,
  };

  assert.throws(
    () => receipts.recordLtxReferenceSemanticMeasurementsRequested({
      ...request,
      artifactSha256: wrongArtifactSha256,
    }),
    /do not match this Run's output SHA-256/,
  );
  assert.throws(
    () => receipts.recordLtxReferenceSemanticMeasurementsRequested({
      ...request,
      durationSeconds: durationSeconds + 1,
    }),
    /does not match the receipt-bound media probe/,
  );
  receipts.recordLtxReferenceSemanticMeasurementsRequested(request);
  receipts.recordLtxReferenceSemanticMeasurementsRequested(request);

  let receipt = readGenerationReceipt(run.runId);
  const requestEvents = eventsWithKey(
    receipt,
    receipts.LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
  );
  assert.equal(requestEvents.length, 1, "a request retry must not duplicate evidence");
  assert.equal(requestEvents[0].payload.artifactSha256, run.artifactSha256);
  assert.deepEqual(requestEvents[0].payload.measurements, [{
    instrument: { id: "ffmpeg-decoded-video-duration", version: "1" },
    name: "durationSeconds",
    value: durationSeconds,
    visibilityLimits: null,
  }]);

  const advisoryMeasurements = [
    {
      instrument: { id: "opencv-frame-difference", version: "1" },
      name: "motionMean",
      value: 4.39,
      visibilityLimits: {
        advisory: true,
        note: "Frame difference is sensitive to cuts and camera motion.",
      },
    },
    {
      instrument: { id: "insightface-cosine-similarity", version: "1" },
      name: "identitySimilarity",
      value: { selfFirstLast: 0.51, anchorMean: null },
      visibilityLimits: {
        advisory: true,
        note: "Pose, lighting, crop, softness, and compression confound this score.",
      },
    },
  ];
  const terminal = {
    ...request,
    outcome: { state: "complete", measurements: advisoryMeasurements },
  };
  assert.throws(
    () => receipts.recordLtxReferenceSemanticMeasurementsTerminal(terminal),
    /explicit request on a succeeded Run/,
  );

  succeedRun(run.runId);
  assert.throws(
    () => receipts.recordLtxReferenceSemanticMeasurementsTerminal({
      ...terminal,
      durationSeconds: durationSeconds + 1,
    }),
    /explicit request on a succeeded Run/,
  );
  assert.throws(
    () => receipts.recordLtxReferenceSemanticMeasurementsTerminal({
      ...terminal,
      artifactSha256: wrongArtifactSha256,
    }),
    /do not match this Run's output SHA-256/,
  );
  receipts.recordLtxReferenceSemanticMeasurementsTerminal(terminal);
  receipts.recordLtxReferenceSemanticMeasurementsTerminal(terminal);

  receipt = readGenerationReceipt(run.runId);
  const terminalEvents = eventsWithKey(
    receipt,
    receipts.LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
  );
  assert.equal(terminalEvents.length, 1, "a terminal retry must not duplicate evidence");
  assert.equal(receipt.run.status, "succeeded");
  assert.equal(receipt.links.measurements.state, "present");
  assert.equal(terminalEvents[0].payload.artifactSha256, run.artifactSha256);
  assert.deepEqual(terminalEvents[0].payload.measurements[0], {
    instrument: { id: "ffmpeg-decoded-video-duration", version: "1" },
    name: "durationSeconds",
    value: durationSeconds,
    visibilityLimits: null,
  });
  assert.deepEqual(terminalEvents[0].payload.measurements.slice(2), advisoryMeasurements);
  assert.deepEqual(terminalEvents[0].payload.semanticMeasurements, {
    state: "complete",
    instrumentSet: "ltx-reference-semantic-v1",
    advisory: true,
  });
});

test("semantic scorer failure is a present advisory fact and leaves the Run succeeded", async () => {
  const run = await createOutputBoundRun({
    runId: randomUUID(),
    shotId: "semantic-failed-shot",
    outputName: "failed.mp4",
    bytes: Buffer.from("exact scorer-failure candidate bytes\n", "utf8"),
  });
  const request = {
    runId: run.runId,
    artifactSha256: run.artifactSha256,
    durationSeconds,
  };
  receipts.recordLtxReferenceSemanticMeasurementsRequested(request);
  succeedRun(run.runId);

  const failureReason = "Identity scorer model was unavailable.";
  const completedMotion = {
    instrument: { id: "opencv-frame-difference-profile", version: "1" },
    name: "motionProfile",
    value: { status: "complete", motionMean: 4.39 },
    visibilityLimits: { advisory: true },
  };
  const terminal = {
    ...request,
    outcome: {
      state: "failed",
      reason: failureReason,
      measurements: [completedMotion],
    },
  };
  receipts.recordLtxReferenceSemanticMeasurementsTerminal(terminal);
  receipts.recordLtxReferenceSemanticMeasurementsTerminal(terminal);

  const receipt = readGenerationReceipt(run.runId);
  const terminalEvents = eventsWithKey(
    receipt,
    receipts.LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
  );
  assert.equal(terminalEvents.length, 1);
  assert.equal(receipt.run.status, "succeeded");
  assert.equal(receipt.run.lastError, null);
  assert.equal(receipt.links.measurements.state, "present");
  assert.deepEqual(terminalEvents[0].payload.measurements[0], {
    instrument: { id: "ffmpeg-decoded-video-duration", version: "1" },
    name: "durationSeconds",
    value: durationSeconds,
    visibilityLimits: null,
  });
  assert.deepEqual(terminalEvents[0].payload.measurements[1], {
    instrument: { id: "ltx-reference-semantic-suite", version: "1" },
    name: "semanticMeasurementStatus",
    value: { state: "failed", reason: failureReason },
    visibilityLimits: { advisory: true },
  });
  assert.deepEqual(terminalEvents[0].payload.measurements[2], completedMotion);
  assert.deepEqual(terminalEvents[0].payload.semanticMeasurements, {
    state: "failed",
    instrumentSet: "ltx-reference-semantic-v1",
    advisory: true,
    reason: failureReason,
  });
});

test("startup reaps only the exact semantic lease left after terminal persistence", async () => {
  const run = await createOutputBoundRun({
    runId: randomUUID(),
    shotId: "semantic-terminal-crash-shot",
    outputName: "terminal-crash.mp4",
    bytes: Buffer.from("exact terminal-crash candidate bytes\n", "utf8"),
  });
  const request = {
    runId: run.runId,
    artifactSha256: run.artifactSha256,
    durationSeconds,
  };
  receipts.recordLtxReferenceSemanticMeasurementsRequested(request);
  succeedRun(run.runId);

  let receipt = readGenerationReceipt(run.runId);
  const requestEvent = eventsWithKey(
    receipt,
    receipts.LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
  )[0];
  assert.ok(requestEvent?.eventId);
  const ownerId = `semantic-qa:${run.runId}:${requestEvent.eventId}`;
  assert.equal(claimLtxSlot(ownerId, "Semantic QA · CPU/RAM", Date.now()), true);

  receipts.recordLtxReferenceSemanticMeasurementsTerminal({
    ...request,
    outcome: { state: "failed", reason: "fixture persisted before simulated crash" },
  });
  receipt = readGenerationReceipt(run.runId);
  assert.equal(
    eventsWithKey(receipt, receipts.LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY).length,
    1,
  );
  assert.equal(ltxSlotSnapshot()?.promptId, ownerId);

  const summary = await runLtxReferenceSemanticMeasurementPass({
    inspectQueueSafety: testQueueSafety,
  });
  assert.deepEqual(summary, {
    scanned: 0,
    eligible: 0,
    claimed: 0,
    succeeded: 0,
    failed: 0,
    held: 0,
    skipped: 0,
  });
  assert.equal(ltxSlotSnapshot(), null);
});

test("an unprojectable oldest request does not block the next exact candidate", async () => {
  const malformed = await createOutputBoundRun({
    runId: randomUUID(),
    shotId: "semantic-malformed-oldest-shot",
    outputName: "malformed-oldest.mp4",
    bytes: Buffer.from("malformed oldest output bytes\n", "utf8"),
  });
  await fs.rm(
    path.join(
      inputDir,
      malformed.sourceKeyframe.subfolder,
      malformed.sourceKeyframe.filename,
    ),
  );
  appendGenerationReceiptEvidence({
    runId: malformed.runId,
    evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
    eventKey: "input-artifact:test-unprojectable",
    link: "input-artifact",
    state: "failed",
    payload: { reason: "Malformed projection fixture." },
  });
  receipts.recordLtxReferenceSemanticMeasurementsRequested({
    ...malformed,
    durationSeconds,
  });
  succeedRun(malformed.runId);

  const valid = await createOutputBoundRun({
    runId: randomUUID(),
    shotId: "semantic-valid-after-malformed-shot",
    outputName: "valid-after-malformed.mp4",
    bytes: Buffer.from("valid later output bytes\n", "utf8"),
    frozenBytes: Buffer.from("exact frozen image bytes\n", "utf8"),
  });
  receipts.recordLtxReferenceSemanticMeasurementsRequested({
    ...valid,
    durationSeconds,
  });
  succeedRun(valid.runId);

  const summary = await runLtxReferenceSemanticMeasurementPass({
    inspectQueueSafety: testQueueSafety,
  });
  assert.equal(summary.scanned, 1);
  assert.equal(
    summary.succeeded,
    1,
    JSON.stringify(summary),
  );
  assert.equal(summary.held, 0);

  const malformedReceipt = readGenerationReceipt(malformed.runId);
  assert.equal(
    eventsWithKey(
      malformedReceipt,
      receipts.LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
    ).length,
    0,
    "projection failure must not invent terminal evidence",
  );
  const validReceipt = readGenerationReceipt(valid.runId);
  const terminal = eventsWithKey(
    validReceipt,
    receipts.LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
  );
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0].payload.semanticMeasurements.state, "complete");
  assert.deepEqual(
    terminal[0].payload.measurements.slice(2).map((entry) => entry.value.status),
    ["complete"],
  );
  assert.equal(ltxSlotSnapshot(), null);
});

test("a motion failure persists as a failed advisory observation and leaves the Run succeeded", async () => {
  /* Since 2026-12-06 the pass records motion only (identity and composition went with InsightFace, §8dz). */
  const run = await createOutputBoundRun({
    runId: randomUUID(),
    shotId: "semantic-motion-failure-shot",
    outputName: "motion-failure.mp4",
    bytes: Buffer.from("motion failure output bytes\n", "utf8"),
    frozenBytes: Buffer.from("motion failure frozen image bytes\n", "utf8"),
  });
  receipts.recordLtxReferenceSemanticMeasurementsRequested({
    ...run,
    durationSeconds,
  });
  succeedRun(run.runId);

  process.env.ZB_SEMANTIC_RECEIPT_FAKE = "motion-fail";
  try {
    const summary = await runLtxReferenceSemanticMeasurementPass({
      inspectQueueSafety: testQueueSafety,
    });
    assert.equal(summary.scanned, 1);
    assert.equal(summary.succeeded, 0);
    assert.equal(
      summary.failed,
      1,
      `the worker durably settled the advisory suite failure: ${JSON.stringify(summary)}`,
    );
  } finally {
    delete process.env.ZB_SEMANTIC_RECEIPT_FAKE;
  }

  const receipt = readGenerationReceipt(run.runId);
  assert.equal(receipt.run.status, "succeeded");
  const terminal = eventsWithKey(
    receipt,
    receipts.LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
  );
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0].payload.semanticMeasurements.state, "failed");
  assert.match(terminal[0].payload.semanticMeasurements.reason, /^motionProfile: motion decoder unavailable/);
  assert.deepEqual(
    terminal[0].payload.measurements.slice(2).map((entry) => [entry.name, entry.value.status]),
    [["motionProfile", "failed"]],
  );
  assert.equal(
    terminal[0].payload.measurements[2].visibilityLimits.observation,
    "unavailable",
  );
  assert.equal(ltxSlotSnapshot(), null);
});
