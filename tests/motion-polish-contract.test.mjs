import { test } from "node:test";
import assert from "node:assert/strict";

import { assertGenerationReceiptPayloadContract } from "@/lib/receipts/contracts";
import {
  MOTION_POLISH_EVIDENCE_EPOCH,
  MOTION_POLISH_RECIPE,
  assertMotionPolishMediaValidation,
  createMotionPolishInitialReceiptEvidence,
  createMotionPolishPreviewRecord,
  createMotionPolishTerminalEvidence,
  isReceiptedMotionPolishPreview,
} from "@/lib/projects/motion-polish-contract";

const RUN_ID = "9af9ca9e-3ca7-4fbe-8210-a814f2f93258";
const SOURCE_RUN_ID = "29a8bece-87e1-4889-8cbf-505589eca773";
const SOURCE_SHA = "1".repeat(64);
const OUTPUT_SHA = "2".repeat(64);
const SOURCE_BINDING = `legacy:output-artifact:${"3".repeat(64)}`;

const source = {
  ref: {
    filename: "source.mp4",
    subfolder: "video/project",
    type: "output",
  },
  runId: SOURCE_RUN_ID,
  sha256: SOURCE_SHA,
  byteLength: 400_000,
  receiptBinding: {
    runId: SOURCE_RUN_ID,
    bindingId: SOURCE_BINDING,
    artifactId: `sha256:${SOURCE_SHA}`,
  },
};

const output = {
  ref: {
    filename: `motion-polish-${RUN_ID}.mp4`,
    subfolder: "export/project/motion-polish",
    type: "output",
  },
  sha256: OUTPUT_SHA,
  byteLength: 700_000,
  durationSeconds: 5.04,
  width: 960,
  height: 544,
  fps: 48,
  audioSha256: "4".repeat(64),
};

test("Motion Polish initializes an explicit non-Comfy receipt around one exact source", () => {
  const initialized = createMotionPolishInitialReceiptEvidence({
    runId: RUN_ID,
    projectId: "project-1",
    shotId: "shot-1",
    source,
    targetFps: 48,
  });

  assert.equal(initialized.evidenceEpoch, MOTION_POLISH_EVIDENCE_EPOCH);
  assert.equal(initialized.evidence.intent.state, "present");
  assert.equal(initialized.evidence["workflow-package"].state, "not-applicable");
  assert.equal(initialized.evidence["declared-bindings"].state, "not-applicable");
  assert.equal(initialized.evidence["submitted-graph"].state, "not-applicable");
  assert.equal(initialized.evidence["executed-graph"].state, "not-applicable");
  assert.equal(initialized.evidence["input-artifact"].state, "present");
  assert.equal(initialized.evidence["output-artifact"].state, "not-run");
  assert.equal(initialized.evidence.measurements.state, "not-run");
  assert.equal(initialized.evidence["human-verdict"].state, "not-run");

  for (const [link, evidence] of Object.entries(initialized.evidence)) {
    assertGenerationReceiptPayloadContract(link, evidence.state, evidence.payload, {
      runId: RUN_ID,
    });
  }

  assert.deepEqual(
    initialized.evidence["input-artifact"].payload.producer,
    { state: "present", runId: SOURCE_RUN_ID, bindingId: SOURCE_BINDING },
  );
});

test("Motion Polish terminal evidence binds validated output to the exact input bytes", () => {
  const terminal = createMotionPolishTerminalEvidence({
    runId: RUN_ID,
    source,
    output,
  });

  assertGenerationReceiptPayloadContract(
    "output-artifact",
    "present",
    terminal.outputArtifact,
    { runId: RUN_ID },
  );
  assertGenerationReceiptPayloadContract(
    "measurements",
    "present",
    terminal.measurements,
    { runId: RUN_ID },
  );
  assert.deepEqual(terminal.outputArtifact.derivedFrom.artifacts, [
    {
      runId: RUN_ID,
      bindingId: "input:source-clip:0",
      artifactId: `sha256:${SOURCE_SHA}`,
    },
  ]);
  assert.equal(terminal.measurements.artifactSha256, OUTPUT_SHA);
  assert.equal(terminal.measurements.measurements[0].name, "mediaIntegrity");
});

test("only a complete receipt-linked record is a receipted Motion Polish preview", () => {
  const preview = createMotionPolishPreviewRecord({
    runId: RUN_ID,
    source,
    output,
    createdAt: "2026-07-15T21:30:00.000Z",
  });

  assert.equal(preview.kind, "motion-polish-v1");
  assert.equal(preview.recipeRevisionId, MOTION_POLISH_RECIPE.revisionId);
  assert.equal(preview.runId, RUN_ID);
  assert.equal(preview.source.sha256, SOURCE_SHA);
  assert.equal(preview.output.sha256, OUTPUT_SHA);
  assert.equal(preview.fps, 48);
  assert.equal(isReceiptedMotionPolishPreview(preview), true);
  assert.equal(
    isReceiptedMotionPolishPreview({
      ref: output.ref,
      fps: 48,
      createdAt: "2026-07-15T21:30:00.000Z",
    }),
    false,
  );
});

test("Motion Polish rejects derivatives that change raster, duration, target fps, or audio", () => {
  const sourceMedia = {
    durationSeconds: 5.04,
    width: 960,
    height: 544,
    fps: 24,
    audioSha256: "5".repeat(64),
  };
  const validOutput = { ...sourceMedia, fps: 48 };
  assert.equal(
    assertMotionPolishMediaValidation({
      source: sourceMedia,
      output: validOutput,
      targetFps: 48,
    }).passed,
    true,
  );
  assert.throws(() =>
    assertMotionPolishMediaValidation({
      source: sourceMedia,
      output: { ...validOutput, width: 1920 },
      targetFps: 48,
    }), /changed raster/);
  assert.throws(() =>
    assertMotionPolishMediaValidation({
      source: sourceMedia,
      output: { ...validOutput, durationSeconds: 4.5 },
      targetFps: 48,
    }), /changed duration/);
  assert.throws(() =>
    assertMotionPolishMediaValidation({
      source: sourceMedia,
      output: { ...validOutput, fps: 24 },
      targetFps: 48,
    }), /expected 48fps/);
  assert.throws(() =>
    assertMotionPolishMediaValidation({
      source: sourceMedia,
      output: { ...validOutput, audioSha256: "6".repeat(64) },
      targetFps: 48,
    }), /audio stream exactly/);
});
