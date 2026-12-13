import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sheetFixture, SHEET_PACKAGE, readHistoricalSheetSource } from "./ltx-ingredients-reference-only-fixture.mjs";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { queueRenderStage } from "@/lib/projects/render-stage-server";
import { createRenderStageJob } from "@/lib/projects/gpu-job-store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { recordLtxReferencePreparation } from "@/lib/receipts/ltx-reference";

const BYTES = Buffer.from("exact frozen reference sheet in isolated CPU stage fixture\n");
async function fixture() {
  const f = sheetFixture(SHEET_PACKAGE, { runId: randomUUID(), shotId: randomUUID(), identity: { sha256: sha256Hex(BYTES), byteLength: BYTES.length } });
  const job = createRenderStageJob({ projectId: f.project.id, shotId: f.shot.id, stage: "clip", lane: "ltx-template-reference", referenceSnapshot: f.snapshot });
  await fs.writeFile(path.join(process.env.COMFY_INPUT_DIR, f.frozen.filename), BYTES);
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [f.project], __itemsMigrated: true }));
  return { ...f, job };
}

async function saveFixture(f) {
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [f.project], __itemsMigrated: true }));
}

function stageInput(f) {
  return { projectId: f.project.id, shotId: f.shot.id, stage: "clip", lane: "ltx-template-reference", trackingPromptId: f.job.id,
    referenceSnapshot: f.snapshot, assertLive() {}, assertCanSubmit() {},
    onTemplatePrepared() { assert.fail("invalid input must refuse before compilation"); },
    onTemplateSubmitting() { assert.fail("must never submit"); }, onTemplateAccepted() { assert.fail("must never submit"); } };
}

async function compileStage(t, f) {
  const stop = new Error("CPU control stops after the existing worker compilation, before any model preparation");
  let candidate;
  t.mock.method(globalThis, "fetch", () => assert.fail("CPU stage must never contact ComfyUI or load a model"));
  await assert.rejects(queueRenderStage({ projectId: f.project.id, shotId: f.shot.id, stage: "clip", lane: "ltx-template-reference",
    trackingPromptId: f.job.id, referenceSnapshot: f.snapshot, assertLive() {}, assertCanSubmit() {},
    onTemplatePrepared(value) { candidate = value; throw stop; },
    onTemplateSubmitting() { assert.fail("must stop before GPU submission"); },
    onTemplateAccepted() { assert.fail("must never submit"); },
  }), error => error === stop);
  assert.ok(candidate, "the actual queueRenderStage owner reaches compilation");
  return candidate;
}

test("the real reference-only stage compiles its frozen sheet without a still, cast or source-file read", async t => {
  const f = await fixture();
  assert.equal(f.shot.keyframe, null);
  assert.equal(Object.keys(f.project.castDescriptors ?? {}).length, 0);
  const beforeFiles = await fs.readdir(process.env.COMFY_INPUT_DIR);
  const candidate = await compileStage(t, f);
  assert.equal(candidate.workflow["2000"].inputs.image, f.frozen.filename);
  assert.equal(candidate.workflow["1007"].inputs.text, f.shot.prompt);
  assert.deepEqual(candidate.workflow["2002"].inputs.latent, ["1016", 0]);
  assert.equal(candidate.receipt.slots.some(s => s.name === "referenceImage"), false);
  assert.deepEqual(await fs.readdir(process.env.COMFY_INPUT_DIR), beforeFiles, "stage must not compose or stage a second sheet");
  // Replay the recorded pre-retirement status with the unchanged graph bytes.
  const source = await readHistoricalSheetSource();
  await recordLtxReferencePreparation({ runId: f.job.id, snapshot: f.snapshot, source, compilation: candidate, inputImage: f.frozen });
  assert.equal(readGenerationReceipt(f.job.id).links["input-artifact"].latestEvent.payload.role, "reference-sheet");
});

test("reference-only stage keeps the admitted geometry when project defaults change", async t => {
  const f = await fixture();
  delete f.shot.ltxRenderBudgetId;
  f.project.ltxRenderBudgetId = "upscaled-2x";
  await saveFixture(f);
  const candidate = await compileStage(t, f);
  assert.equal(candidate.workflow["1016"].inputs.width, 960);
  assert.equal(candidate.workflow["1016"].inputs.height, 544);
  const source = await readHistoricalSheetSource();
  await recordLtxReferencePreparation({ runId: f.job.id, snapshot: f.snapshot, source, compilation: candidate, inputImage: f.frozen });
});

test("reference-only stage refuses changed frozen sheet bytes before model preparation", async t => {
  const f = await fixture();
  await fs.writeFile(path.join(process.env.COMFY_INPUT_DIR, f.frozen.filename), "different frozen bytes");
  t.mock.method(globalThis, "fetch", () => assert.fail("no model or Comfy call is permitted"));
  await assert.rejects(() => queueRenderStage(stageInput(f)), /frozen LTX reference sheet/i);
});

test("reference-only source authority cannot be executed through an opening-image package", async t => {
  const f = await fixture();
  f.shot.ltxPackageId = "ltx25-i2v";
  await saveFixture(f);
  t.mock.method(globalThis, "fetch", () => assert.fail("no model or Comfy call is permitted"));
  await assert.rejects(() => queueRenderStage(stageInput(f)), /package conflicts with the admitted reference-sheet authority/);
});

test("a reference-only clip validates its motion instruction without requiring still-authoring text", async t => {
  const f = await fixture();
  f.shot.motionPrompt = f.snapshot.rawPrompt;
  f.shot.prompt = "";
  await saveFixture(f);
  const candidate = await compileStage(t, f);
  assert.equal(candidate.workflow["1007"].inputs.text, f.snapshot.rawPrompt);
});

test("the real stage refuses new preparation of the retired package before model verification", async t => {
  const f = await fixture();
  let candidate;
  const before = readGenerationReceipt(f.job.id);
  t.mock.method(globalThis, "fetch", () => assert.fail("a retired source must stop before any Comfy call"));
  await assert.rejects(() => queueRenderStage({ ...stageInput(f), onTemplatePrepared(value) { candidate = value; } }),
    /registered sovereign LTX API package/);
  assert.ok(candidate, "historical bytes remain compilable for inspection");
  assert.deepEqual(readGenerationReceipt(f.job.id), before, "no new preparation is recorded");
  assert.deepEqual(await fs.readFile(path.join(process.env.COMFY_INPUT_DIR, f.frozen.filename)), BYTES);
});
