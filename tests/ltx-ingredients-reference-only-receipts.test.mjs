import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sheetFixture, SHEET_PACKAGE, readHistoricalSheetSource } from "./ltx-ingredients-reference-only-fixture.mjs";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { createRenderStageJob } from "@/lib/projects/gpu-job-store";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { buildLtxReference } from "@/lib/comfy/ltx-reference-lane";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import * as receipts from "@/lib/receipts/ltx-reference";

const BYTES = Buffer.from("frozen reviewed sheet bytes for receipt integrity\n");
async function fixture() {
  const f = sheetFixture(SHEET_PACKAGE, { runId: randomUUID(), shotId: randomUUID(), identity: { sha256: sha256Hex(BYTES), byteLength: BYTES.length } });
  // Distinct resource identity permits independent admitting Runs in this isolated ledger.
  const id = f.current.runId;
  const job = createRenderStageJob({ id, projectId: f.project.id, shotId: f.shot.id, stage: "clip", sourceSeed: f.shot.seed, lane: "ltx-template-reference", referenceSnapshot: f.snapshot });
  const filename = path.join(process.env.COMFY_INPUT_DIR, f.frozen.filename);
  await fs.writeFile(filename, BYTES);
  return { ...f, job, filename };
}

test("the actual admitting receipt names the sheet authority instead of claiming an opening frame", async () => {
  const f = await fixture();
  const receipt = readGenerationReceipt(f.job.id);
  assert.equal(receipt.status, "available");
  const context = receipt.links.intent.latestEvent.payload.admissionContext;
  assert.deepEqual(context.referenceSourceAuthority, { kind: "shot-reference-sheet" });
  assert.equal(Object.hasOwn(context, "startFrameAuthority"), false);
});

async function prepare(f, persist = true) {
  const source = await readHistoricalSheetSource();
  const compilation = buildLtxReference(source.parsed, source.rawSha256, {
    prompt: f.snapshot.rawPrompt, negativePrompt: f.snapshot.negativePrompt ?? "",
    referenceSheetName: f.frozen.filename, seed: f.snapshot.seed, outputPrefix: f.snapshot.outputPrefix,
  }, { width: 960, height: 544, fps: 24, durationSeconds: 5 }, {}, SHEET_PACKAGE);
  if (persist) await receipts.recordLtxReferencePreparation({ runId: f.job.id, snapshot: f.snapshot, source, compilation, inputImage: f.frozen });
  return { source, compilation };
}

test("historical preparation and settlement bind the exact frozen sheet with its correct input role", async () => {
  const f = await fixture();
  const { source, compilation } = await prepare(f);
  const receipt = readGenerationReceipt(f.job.id);
  const artifact = receipt.links["input-artifact"].latestEvent.payload;
  assert.equal(artifact.role, "reference-sheet");
  assert.equal(artifact.sha256, f.identity.sha256);
  assert.equal(artifact.byteLength, BYTES.length);
  assert.deepEqual(artifact.locator, f.frozen);
  assert.equal(Object.hasOwn(artifact, "referenceSheet"), false, "the primary sheet is not a fictional second input");
  const binding = compilation.receipt.slots.find(slot => slot.name === "referenceSheet");
  assert.equal(binding.expected, f.frozen.filename);
  assert.ok(!compilation.receipt.slots.some(slot => slot.name === "referenceImage"));
  receipts.recordLtxReferenceSubmittedGraph({ runId: f.job.id, promptId: f.job.id, workflow: compilation.workflow,
    modelVerification: { manifestSha256: source.modelManifest.manifestSha256, verifiedAt: "2026-09-08T00:00:00.000Z",
      artifacts: source.modelManifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })) } });
  const checkpoint = receipts.readLtxReferenceSettlementCheckpoint(f.job.id, f.job.id, f.snapshot);
  assert.equal(checkpoint.acceptedGraphSha256, compilation.receipt.submittedGraphSha256);
});

test("preparation refuses missing or changed frozen sheet bytes and a second sheet claim", async () => {
  for (const missing of [false, true]) {
    const f = await fixture();
    if (missing) await fs.unlink(f.filename);
    else await fs.writeFile(f.filename, "changed reference bytes");
    await assert.rejects(() => prepare(f), /could not be read|enqueue-time/);
  }
  const f = await fixture();
  const { source, compilation } = await prepare(f, false);
  await assert.rejects(() => receipts.recordLtxReferencePreparation({ runId: f.job.id, snapshot: f.snapshot, source, compilation, inputImage: f.frozen,
    referenceSheet: { ...f.identity, locator: f.frozen.filename, panels: [] } }), /primary input/);
  await assert.rejects(() => receipts.recordLtxReferencePreparation({ runId: f.job.id, snapshot: f.snapshot, source, compilation,
    inputImage: { ...f.frozen, filename: "other.png" } }), /input locator conflicts/);
});

test("settlement refuses a forged or missing reference-sheet role even when graph and image hashes match", async () => {
  for (const role of [undefined, "start-image", "reference-sheet"]) {
    const f = await fixture();
    const { source, compilation } = await prepare(f, false);
    const append = (eventKey, link, state, payload) => appendGenerationReceiptEvidence({ runId: f.job.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH, eventKey, link, state, payload });
    append("workflow-package:prepared", "workflow-package", "present", { contractVersion: 1,
      packageId: source.manifest.id, revisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
      rawSourceSha256: source.rawSha256, sourceGraphSha256: source.structuralSha256, format: source.format,
      operationalStatus: source.manifest.operationalStatus, artifactRole: source.manifest.artifactRole,
      provenanceClass: source.manifest.provenanceClass, sourceProvenance: source.manifest.sourceProvenance, modelManifest: source.modelManifest });
    append("declared-bindings:prepared", "declared-bindings", "present", { contractVersion: 1, slots: compilation.receipt.slots });
    append("submitted-graph:candidate-prepared", "submitted-graph", "not-run", { reason: "Isolated CPU receipt fixture",
      candidateGraphSha256: compilation.receipt.submittedGraphSha256, candidateGraph: compilation.workflow });
    append("input-artifact:prepared", "input-artifact", "present", { contractVersion: 1,
      artifactId: `sha256:${f.identity.sha256}`, ...f.identity, mediaKind: "image", locator: f.frozen,
      ...(role === undefined ? {} : { role }) });
    receipts.recordLtxReferenceSubmittedGraph({ runId: f.job.id, promptId: f.job.id, workflow: compilation.workflow,
      modelVerification: { manifestSha256: source.modelManifest.manifestSha256, verifiedAt: "2026-09-08T00:00:00.000Z",
        artifacts: source.modelManifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })) } });
    const checkpoint = () => receipts.readLtxReferenceSettlementCheckpoint(f.job.id, f.job.id, f.snapshot);
    if (role === "reference-sheet") assert.equal(checkpoint().acceptedGraphSha256, compilation.receipt.submittedGraphSha256);
    else assert.throws(checkpoint, /reference-sheet role conflicts/);
  }
});


test("the current retired source refuses new preparation while historical receipts remain readable", async () => {
  const f = await fixture();
  const { compilation } = await prepare(f, false);
  const source = await readWorkflowCatalogSource(SHEET_PACKAGE);
  assert.equal(source.manifest.operationalStatus, "retired");
  const before = readGenerationReceipt(f.job.id);
  await assert.rejects(receipts.recordLtxReferencePreparation({
    runId: f.job.id, snapshot: f.snapshot, source, compilation, inputImage: f.frozen,
  }), /registered sovereign LTX API package/);
  assert.deepEqual(readGenerationReceipt(f.job.id), before, "refusal cannot append a new preparation");
  assert.deepEqual(await fs.readFile(f.filename), BYTES);
});
