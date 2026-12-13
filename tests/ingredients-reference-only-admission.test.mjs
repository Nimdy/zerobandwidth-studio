import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { buildLtxReference, ltxLaneParityExpectation } from "@/lib/comfy/ltx-reference-lane";
import { validateShotPatch } from "@/lib/projects/validate";
import { updateShot, getProject } from "@/lib/projects/store";
import { enqueueRenderStageJob } from "@/lib/projects/render-job-server";
import { getJob } from "@/lib/projects/gpu-job-store";
import { cockpitDb } from "@/lib/server/sqlite";
import { renderVerbTargets } from "@/lib/projects/render-queue-order";
import { renderAllTargets, enqueueProjectRenders } from "@/lib/projects/render-all-server";

const packageId = "ltx25-ingredients-reference-only";
const prompt = "Reference sheet: The portrait on the left and body in the center show the same woman; the courtyard is on the right.\n\nGenerated video: She stands beside the fountain, breathing gently. The camera stays still.";
const timing = { width: 960, height: 544, fps: 24, durationSeconds: 5 };

test("the shared LTX compiler binds a reference-only sheet without an opening-image slot or prompt rewrite", async () => {
  const source = await readWorkflowCatalogSource(packageId);
  const compilation = buildLtxReference(source.parsed, source.rawSha256, {
    prompt, referenceSheetName: "frozen-sheet.png", seed: 42, outputPrefix: "video/reference-control",
  }, timing, {}, packageId);
  assert.equal(compilation.workflow["1007"].inputs.text, prompt);
  assert.equal(compilation.workflow["2000"].inputs.image, "frozen-sheet.png");
  assert.equal(compilation.receipt.slots.some(slot => slot.name === "referenceImage"), false);
  assert.equal(ltxLaneParityExpectation(packageId).required.some(slot => slot.name === "referenceImage"), false);
  assert.throws(() => buildLtxReference(source.parsed, source.rawSha256, {
    prompt, seed: 42, outputPrefix: "video/missing-sheet",
  }, timing, {}, packageId), /no sheet filename/);
});

test("the sheet source cannot be persisted with an unsafe locator, missing byte identity or invalid canvas", () => {
  const sheet = { version: 1, ref: ref("sheet.png", "sheets"), sha256: "a".repeat(64), byteLength: 500, width: 960, height: 544 };
  assert.equal(validateShotPatch({ ingredientsReferenceSheet: sheet }), null);
  for (const invalid of [
    { ...sheet, ref: { ...sheet.ref, filename: "../sheet.png" } },
    { ...sheet, sha256: "missing" }, { ...sheet, byteLength: 0 }, { ...sheet, width: 0 },
    { ...sheet, panels: [{ label: "Face", ref: sheet.ref, sha256: "missing" }] },
  ]) assert.match(validateShotPatch({ ingredientsReferenceSheet: invalid }) ?? "", /reference sheet/i);
});

async function fixture(id, overrides = {}) {
  const image = await sharp({ create: { width: 960, height: 544, channels: 3, background: "#405060" } }).png().toBuffer();
  const sheetRef = ref(`${id}.png`, "reference-sheets");
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, sheetRef.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, sheetRef.subfolder, sheetRef.filename), image);
  const sheet = { version: 1, ref: sheetRef, sha256: createHash("sha256").update(image).digest("hex"), byteLength: image.length, width: 960, height: 544 };
  const shot = { ...mkShot({ keyframe: null, width: 1920, height: 1088, status: "draft", stage: "idle" }),
    ltxPackageId: packageId, ltxRenderBudgetId: "native", motionEngine: "ltx", motionPrompt: prompt,
    ingredientsReferenceSheet: sheet, ...overrides };
  const project = mkProject([shot], { id, slug: id, castPolicy: "none", ltxRenderBudgetId: "native" });
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return { project, shot, sheet, image };
}

test("the atomic sheet write refuses an active Shot owner and geometry changed before its lock", async () => {
  let { project, shot } = await fixture("sheet-active-store", { status: "rendering", promptId: "active-owner" });
  await assert.rejects(updateShot(project.id, shot.id, { ingredientsReferenceSheet: null }), /active|render|owns/i);
  ({ project, shot } = await fixture("sheet-size-store"));
  await assert.rejects(updateShot(project.id, shot.id, { ingredientsReferenceSheet: { ...shot.ingredientsReferenceSheet, width: 1024 } }), /reference sheet|geometry/i);
  assert.equal((await getProject(project.id)).shots[0].ingredientsReferenceSheet.width, 960);
});

for (const pin of ["shot", "project"]) {
  test(`retired Ingredients ${pin} pin refuses a valid new Run before staging, claims or worker startup`, async () => {
    const { project, shot, image } = await fixture(`retired-reference-only-${pin}`, {
      prompt: "", castMemberIds: [], includeCharacter: false,
      ltxKeyframeStrength: 0.85, ltxInputCompression: 18,
    });
    if (pin === "project") {
      delete shot.ltxPackageId;
      project.ltxPackageId = packageId;
      await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
    }
    const before = await getProject(project.id);
    const inputFiles = await fs.readdir(process.env.COMFY_INPUT_DIR, { recursive: true });
    let workerStarts = 0, claims = 0;
    await assert.rejects(enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, {
      startGpuWorker() { workerStarts++; },
      beforePersistShotClaim() { claims++; },
    }), error => {
      assert.equal(error.status, 409);
      assert.match(error.message, /retired/i);
      return true;
    });
    assert.equal(workerStarts, 0);
    assert.equal(claims, 0);
    assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE project_id = ?").get(project.id).count, 0);
    assert.deepEqual(await fs.readdir(process.env.COMFY_INPUT_DIR, { recursive: true }), inputFiles);
    assert.deepEqual(await getProject(project.id), before, "the saved pin, dials and input evidence are unchanged");
    assert.deepEqual(await fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, shot.ingredientsReferenceSheet.ref.subfolder, shot.ingredientsReferenceSheet.ref.filename)), image);
  });
}

for (const defect of ["bytes", "dimensions", "budget", "missing"]) {
  test(`retired Ingredients ${defect} input still refuses as retirement before creating a Run`, async () => {
    const { project, shot } = await fixture(`sheet-refuse-${defect}`);
    if (defect === "bytes") await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, shot.ingredientsReferenceSheet.ref.subfolder, shot.ingredientsReferenceSheet.ref.filename), "changed image bytes");
    if (defect === "dimensions") shot.ingredientsReferenceSheet.width = 1024;
    if (defect === "budget") shot.ltxRenderBudgetId = "upscaled-2x";
    if (defect === "missing") shot.ingredientsReferenceSheet = null;
    await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
    await assert.rejects(enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, { startGpuWorker() { assert.fail("A retired experiment must not start work"); } }), error => {
      assert.equal(error.status, 409);
      assert.match(error.message, /retired/i);
      return true;
    });
    assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE project_id = ?").get(project.id).count, 0);
  });
}

test("bulk video actions report retirement without scheduling a still or substituting a method", async () => {
  const { project, shot } = await fixture("sheet-bulk");
  assert.deepEqual(renderVerbTargets(project, "keyframes"), []);
  assert.deepEqual(renderAllTargets(project, "keyframes"), []);
  const result = await enqueueProjectRenders({ projectId: project.id, phase: "clips", shotIds: [shot.id] }, {
    getProject,
    async admitArtistKeyframe() { assert.fail("No still should be admitted"); },
    enqueueClip(input) { return enqueueRenderStageJob({ ...input, stage: "clip" }, { startGpuWorker() { assert.fail("No worker should start"); } }); },
  });
  assert.deepEqual(result.admitted, []);
  assert.equal(result.refused.length, 1);
  assert.equal(result.refused[0].shotId, shot.id);
  assert.match(result.refused[0].reason, /retired/i);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE project_id = ?").get(project.id).count, 0);
  assert.equal((await getProject(project.id)).shots[0].ltxPackageId, packageId);
});

// The retired experiment originally exposed that clip admission validated the
// obsolete still prompt. Keep that independently useful behavior on ordinary I2V.
test("ordinary I2V admits exact motion text even when its obsolete still prompt is empty", async () => {
  const { project, shot } = await fixture("ordinary-motion-text", {
    ltxPackageId: "ltx25-i2v", prompt: "", ingredientsReferenceSheet: null,
  });
  shot.keyframe = ref("ordinary-motion-text.png", "reference-sheets");
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const result = await enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, { startGpuWorker() {} });
  const job = getJob(result.jobId);
  assert.equal(job.status, "queued");
  assert.equal(job.payload.referenceSnapshot.rawPrompt, prompt);
  assert.match(job.payload.referenceSnapshot.intent.runEvidence.recipeIdentity.workflowPackageRevisionId, /^ltx25-i2v@sha256:/);
});
