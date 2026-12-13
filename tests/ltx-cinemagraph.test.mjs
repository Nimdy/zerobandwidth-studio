/**
 * THE CREATIVE LAB CINEMAGRAPH (2026-09-14, DGX Spark only). The graph is
 * ltx25-i2v with the Cinemagraph LoRA and nothing else, pinned with its own
 * model manifest; the motion method is offered only where the LoRA is
 * installed; and clip admission refuses a Cinemagraph clip whose motion words
 * lack the trigger rather than appending it.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";

const REPO = path.resolve(import.meta.dirname, "..");
const PKG = await import("@/lib/comfy/ltx25-i2v-cinemagraph-package");
const I2V = await import("@/lib/comfy/ltx25-i2v-package");
const SELECTION = await import("@/lib/comfy/ltx-package-selection");
const { stableJsonSha256, sha256Hex } = await import("@/lib/comfy/template-parity");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const HOSTS = await import("@/lib/system/hardware/workflow-hosts");
const { acceptedLtxPackage } = await import("@/lib/receipts/ltx-accepted-packages");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
const { cockpitDb } = await import("@/lib/server/sqlite");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");

async function withProfile(profileId, fn) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = profileId;
  resetRuntimePolicyCache();
  try {
    return await fn();
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  }
}

test("the Cinemagraph graph is ltx25-i2v with the Cinemagraph LoRA between transformer and guider and nothing else, pinned and Spark-only", async () => {
  const raw = await fs.readFile(path.join(REPO, "templates/ltx25-i2v-cinemagraph.json"));
  assert.equal(sha256Hex(raw), PKG.LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256);
  const graph = JSON.parse(raw.toString("utf8"));
  assert.equal(stableJsonSha256(graph), PKG.LTX25_I2V_CINEMAGRAPH_SOURCE_GRAPH_SHA256);
  assert.deepEqual(graph["2101"], { class_type: "LoraLoaderModelOnly", inputs: { lora_name: "ltx-2.5-22b-lora-cinemagraph-0.9.safetensors", strength_model: 1.0, model: ["1002", 0] } });
  assert.deepEqual(graph["1022"].inputs.model, ["2101", 0], "the guider samples the LoRA-patched transformer");
  const restored = structuredClone(graph);
  delete restored["2101"];
  restored["1022"].inputs.model = ["1002", 0];
  assert.equal(stableJsonSha256(restored), I2V.LTX25_I2V_SOURCE_GRAPH_SHA256, "remove the LoRA and it is ltx25-i2v exactly");
  const manifest = PKG.LTX25_I2V_CINEMAGRAPH_MODEL_MANIFEST;
  assert.equal(stableJsonSha256({ version: manifest.version, artifacts: manifest.artifacts }), manifest.manifestSha256);
  assert.deepEqual(manifest.artifacts.filter((a) => a.role !== "lora"), [...I2V.LTX25_I2V_MODEL_DEPENDENCIES], "the INT8 weights every Spark clip used");
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === "ltx25-i2v-cinemagraph");
  assert.equal(entry.expectedRawSha256, PKG.LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256);
  assert.deepEqual(entry.declaredSlots, [...I2V.LTX25_I2V_DECLARED_SLOTS], "the clip lane binds it exactly as it binds ltx25-i2v");
  assert.deepEqual(HOSTS.workflowPackageHosts("ltx25-i2v-cinemagraph"), ["dgx-spark"]);
  assert.equal(acceptedLtxPackage("ltx25-i2v-cinemagraph").evidenceEpoch, "ltx-2.5-i2v-cinemagraph-candidate");
});

test("the Cinemagraph motion method is offered only where its LoRA is installed", () => {
  assert.deepEqual(SELECTION.ltxMotionCapabilitiesOn("rtx5090"), ["animate", "multi-subject", "reference-sheet"]);
  assert.deepEqual(SELECTION.ltxMotionCapabilitiesOn(null), ["animate", "multi-subject", "reference-sheet"]);
  assert.deepEqual(SELECTION.ltxMotionCapabilitiesOn("dgx-spark"), ["animate", "multi-subject", "reference-sheet", "slow-motion", "bridge", "cinemagraph", "audio-to-video"]);
  assert.deepEqual(SELECTION.resolveLtxMotionConfiguration({ capability: "cinemagraph", outputSize: "native", temporal2x: false }), { ok: true, packageId: "ltx25-i2v-cinemagraph" });
  assert.match(SELECTION.resolveLtxMotionConfiguration({ capability: "cinemagraph", outputSize: "upscaled", temporal2x: false }).reason, /Native size without temporal 2x/);
});

async function cinemagraphShot(id, motionPrompt) {
  const bytes = Buffer.from(`opening image for ${id}\n`);
  const keyframe = { filename: `${id}.png`, subfolder: "keyframes", type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder, keyframe.filename), bytes);
  const shot = {
    ...mkShot({ id: `${id}-shot`, prompt: "A neon motel sign at night.", width: 960, height: 544, fps: 24, durationSeconds: 5 }),
    motionPrompt, keyframe, keyframeRunId: null, ltxPackageId: "ltx25-i2v-cinemagraph", ltxRenderBudgetId: "native", motionEngine: "ltx",
  };
  const project = mkProject([shot], { id, slug: id, castPolicy: "none", ltxRenderBudgetId: "native" });
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return { project, shot };
}

test("clip admission refuses a Cinemagraph clip whose motion words lack CINEMAGRAPH_MOTION, before any claim or worker start, and names the trigger", async () => {
  await withProfile("dgx-spark", async () => {
    const { project, shot } = await cinemagraphShot(`cine-${randomUUID().slice(0, 8)}`, "Only the neon sign flickers; everything else stays perfectly still.");
    let workerStarts = 0;
    let claims = 0;
    await assert.rejects(
      enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, {
        startGpuWorker() { workerStarts++; },
        beforePersistShotClaim() { claims++; },
      }),
      (error) => error.status === 409 && /Cinemagraph needs CINEMAGRAPH_MOTION in the motion words/.test(error.message),
    );
    assert.deepEqual([workerStarts, claims], [0, 0]);
    assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE project_id = ?").get(project.id).count, 0);
  });
  await withProfile("dgx-spark", async () => {
    const { project, shot } = await cinemagraphShot(`cine-${randomUUID().slice(0, 8)}`, "CINEMAGRAPH_MOTION, tripod locked-off static camera, only the neon sign flickers, everything else stays perfectly still, seamless natural loop");
    try {
      await enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, { startGpuWorker() {} });
    } catch (error) {
      assert.doesNotMatch(error.message, /CINEMAGRAPH_MOTION/, "words carrying the trigger pass the trigger check");
    }
  });
  await withProfile("rtx5090", async () => {
    const { project, shot } = await cinemagraphShot(`cine-${randomUUID().slice(0, 8)}`, "CINEMAGRAPH_MOTION, only the neon flickers");
    await assert.rejects(enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, { startGpuWorker() {} }), /only on the DGX Spark/);
  });
});
