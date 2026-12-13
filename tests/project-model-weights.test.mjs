/**
 * THE PROJECT'S MODEL WEIGHTS (owner, 2026-12-09): "if DGX then we can support BF16 ... in the project new project this
 * should be a saved setting", and "we have to make sure these are settings that take into account.... is this int8 or
 * bf16". A precision axis on top of the lane: a Film's plan pins every shot to the two-stage lane by name, so BF16 has
 * to move those pins at resolution, not lose to them. Saved on the project, refused off the Spark, frozen into every
 * clip Run, and read back off each take's own receipt.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { mkProject, mkShot } from "./helpers.mjs";
import {
  LTX_TWO_STAGE_BF16_PACKAGE_ID as BF16,
  LTX_TWO_STAGE_PACKAGE_ID as INT8,
  ltxPackageForWeights,
  ltxPackageModelWeights,
  resolveLtxModelWeights,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { resetRuntimePolicyCache } from "@/lib/system/hardware/profiles";
import { validateCreateProjectInput, validateProjectPatch } from "@/lib/projects/validate";
import { pickProjectEdit } from "@/lib/projects/contracts";
import { toCreateProjectInput } from "@/lib/studio/kernel/piece";
import { takeModelWeightsFromReceipt } from "@/lib/projects/take-model-weights";
import * as store from "@/lib/projects/store";
import { enqueueRenderStageJob } from "@/lib/projects/render-job-server";
import { cockpitDb } from "@/lib/server/sqlite";
import { claimLtxSlot, releaseLtxSlot } from "@/lib/comfy/ltx-lock";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const projectsRoute = await import("@/app/api/projects/route");
const projectRoute = await import("@/app/api/projects/[projectId]/route");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const BRIDGE = "ltx25-i2v-bridge";

async function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  resetRuntimePolicyCache();
  try { return await fn(); }
  finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    resetRuntimePolicyCache();
  }
}

function jsonRequest(url, method, body) {
  return new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

test("BF16 weights move the two-stage lane, pinned or inherited, and nothing else; INT8 and an unread value leave every lane alone", () => {
  assert.equal(resolveLtxModelWeights(undefined), "int8");
  assert.equal(resolveLtxModelWeights(null), "int8");
  assert.equal(resolveLtxModelWeights("fp8"), "int8", "an unknown stored value reads as the default, never as BF16");
  assert.equal(resolveLtxModelWeights("bf16"), "bf16");

  assert.equal(resolveLtxPackageId({ projectWeights: "bf16" }), BF16, "an unpinned shot inherits the two-stage lane, so it moves");
  assert.equal(resolveLtxPackageId({ shotPackageId: INT8, projectWeights: "bf16" }), BF16,
    "a shot the plan pinned to the two-stage lane by name moves too: that is The Last Relay's 25 of 25");
  assert.equal(resolveLtxPackageId({ shotPackageId: "ltx25-i2v-two-stage-crf12", projectWeights: "bf16" }), BF16,
    "a pin spelling the CRF-12 revision is the two-stage lane");
  assert.equal(resolveLtxPackageId({ shotPackageId: BRIDGE, projectWeights: "bf16" }), BRIDGE, "the bridge has no BF16 package");
  assert.equal(resolveLtxPackageId({ shotPackageId: "ltx25-i2v-two-stage-adapter", projectWeights: "bf16" }), "ltx25-i2v-two-stage-adapter");
  assert.equal(resolveLtxPackageId({ shotPackageId: INT8, projectWeights: "int8" }), INT8);
  assert.equal(resolveLtxPackageId({ shotPackageId: INT8 }), INT8, "absent weights render exactly what every project rendered before");
  assert.equal(resolveLtxPackageId({ shotPackageId: BF16, projectWeights: "int8" }), BF16, "a shot's own BF16 pin is the stronger word");
  assert.equal(ltxPackageForWeights(INT8, "bf16"), BF16);
  assert.equal(ltxPackageForWeights(BRIDGE, "bf16"), BRIDGE);
});

test("on the Spark with its encode switch on, BF16 is still BF16 (it has no CRF-12 revision); the 5090 resolves it and its admission refuses", () => {
  assert.equal(resolveLtxPackageId({ shotPackageId: INT8, projectWeights: "bf16", hardwareProfileId: "dgx-spark", masterEncode: "crf12" }), BF16);
  assert.equal(resolveLtxPackageId({ shotPackageId: INT8, projectWeights: "int8", hardwareProfileId: "dgx-spark", masterEncode: "crf12" }), `${INT8}-crf12`);
  assert.equal(resolveLtxPackageId({ shotPackageId: INT8, projectWeights: "bf16", hardwareProfileId: "rtx5090" }), BF16,
    "resolved as asked, never quietly rendered on INT8 instead; the hardware refusal stops it");
});

test("the Run resolver that admission and compilation share carries the project's weights, and a Run admitted on INT8 is a different lane", async () => {
  const { resolveRunLtxPackageId } = await import("@/lib/projects/ltx-run-package");
  await withEnv({ COCKPIT_HARDWARE_PROFILE: "dgx-spark", COCKPIT_ENCODE_PROFILE: undefined }, () => {
    assert.equal(resolveRunLtxPackageId({ shotPackageId: INT8, projectWeights: "bf16" }), BF16);
    assert.equal(resolveRunLtxPackageId({ shotPackageId: INT8, projectWeights: "int8" }), INT8);
    assert.equal(resolveRunLtxPackageId({ shotPackageId: INT8, projectWeights: "bf16", admittedPackageId: BF16 }), BF16);
    assert.equal(resolveRunLtxPackageId({ shotPackageId: INT8, projectWeights: "bf16", admittedPackageId: INT8 }), BF16,
      "a weights change between admission and compile is a different lane, refused downstream like any mid-flight lane change");
  });
});

test("the weights are validated on create and edit, saved at creation, and patchable; anything but int8, bf16 or null is refused", () => {
  assert.equal(validateProjectPatch({ ltxModelWeights: "bf16" }), null);
  assert.equal(validateProjectPatch({ ltxModelWeights: "int8" }), null);
  assert.equal(validateProjectPatch({ ltxModelWeights: null }), null);
  assert.match(validateProjectPatch({ ltxModelWeights: "fp8" }) ?? "", /ltxModelWeights must be one of int8\/bf16/);
  assert.match(validateCreateProjectInput({ name: "Weights", ltxModelWeights: 16 }) ?? "", /ltxModelWeights must be one of/);
  assert.deepEqual(pickProjectEdit({ ltxModelWeights: "bf16", shots: [] }), { ltxModelWeights: "bf16" }, "a browser may set it, and only it");
  const draft = { name: "A piece", kindId: "film", aspect: "16:9", targetSeconds: 60, castPolicy: "single", styleCatalogId: "", filmLook: "", mood: "", brief: "" };
  assert.equal(toCreateProjectInput(draft).ltxModelWeights, undefined, "a form that did not ask sends nothing");
  assert.equal(toCreateProjectInput({ ...draft, modelWeights: "bf16" }).ltxModelWeights, "bf16");
});

test("the create and edit routes refuse BF16 on the 5090 in words, before anything is written, and save it on the Spark", async () => {
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [], __itemsMigrated: true }));
  const refused = await projectsRoute.POST(jsonRequest("http://127.0.0.1/api/projects", "POST", { name: "BF16 here?", ltxModelWeights: "bf16" }));
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /BF16 weights.*only on the DGX Spark.*The project keeps its weights/s);
  assert.equal((await store.listProjects()).length, 0, "no project was created");

  const made = await projectsRoute.POST(jsonRequest("http://127.0.0.1/api/projects", "POST", { name: "INT8 piece" }));
  assert.equal(made.status, 201);
  const { project } = await made.json();
  assert.equal(project.ltxModelWeights, "int8", "stored explicitly, like the render size: what the producer had at setup");
  const ctx = { params: Promise.resolve({ projectId: project.id }) };
  const patch = await projectRoute.PATCH(jsonRequest(`http://127.0.0.1/api/projects/${project.id}`, "PATCH", { ltxModelWeights: "bf16" }), ctx);
  assert.equal(patch.status, 409);
  assert.match((await patch.json()).error, /BF16 weights.*only on the DGX Spark/s, "refused for the machine, before the fence");
  assert.equal((await store.getProjectReadOnly(project.id)).ltxModelWeights, "int8");
  const back = await projectRoute.PATCH(jsonRequest(`http://127.0.0.1/api/projects/${project.id}`, "PATCH", { ltxModelWeights: "int8" }), ctx);
  assert.doesNotMatch((await back.json()).error ?? "", /BF16 weights/, "INT8 is never refused for the machine");

  await withEnv({ COCKPIT_HARDWARE_PROFILE: "dgx-spark" }, async () => {
    const bf16 = await projectsRoute.POST(jsonRequest("http://127.0.0.1/api/projects", "POST", { name: "BF16 piece", ltxModelWeights: "bf16" }));
    assert.equal(bf16.status, 201);
    assert.equal((await bf16.json()).project.ltxModelWeights, "bf16");
    /* Never switched under a render: the weights are a generation field, behind the same fence as the render size. */
    assert.equal(claimLtxSlot("weights-elsewhere", "Shot render · elsewhere", Date.now()), true);
    try {
      const fenced = await projectRoute.PATCH(jsonRequest(`http://127.0.0.1/api/projects/${project.id}`, "PATCH", { ltxModelWeights: "bf16" }), ctx);
      assert.equal(fenced.status, 409);
      assert.match((await fenced.json()).error, /protected workload|heavy-work slot/i, "the render's own slot refuses it");
      assert.equal((await store.getProjectReadOnly(project.id)).ltxModelWeights, "int8");
    } finally {
      releaseLtxSlot("weights-elsewhere");
    }
    /* Past the machine's check, the route reaches the fence (whose ComfyUI read this sandbox cannot answer); the
     * store owner behind it saves the weights. */
    const reached = await projectRoute.PATCH(jsonRequest(`http://127.0.0.1/api/projects/${project.id}`, "PATCH", { ltxModelWeights: "bf16" }), ctx);
    assert.doesNotMatch((await reached.json()).error ?? "", /BF16 weights/);
    assert.equal((await store.updateProject(project.id, { ltxModelWeights: "bf16" })).ltxModelWeights, "bf16");
  });
});

test("a two-stage shot in a BF16 project is admitted as BF16: on the 5090 its clip is refused before any claim, staging or worker start", async () => {
  const runId = randomUUID();
  const bytes = Buffer.from("opening image for weights\n");
  const keyframe = { filename: "weights.png", subfolder: "keyframes", type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder, keyframe.filename), bytes);
  const shot = {
    ...mkShot({ id: `weights-shot-${runId}`, prompt: "She turns toward the window.", width: 1536, height: 864, fps: 24, durationSeconds: 5 }),
    keyframe, keyframeRunId: null, ltxPackageId: INT8, ltxRenderBudgetId: "upscaled-2x", motionEngine: "ltx",
  };
  const project = mkProject([shot], { id: `weights-${runId}`, slug: `weights-${runId}`, castPolicy: "none", ltxRenderBudgetId: "upscaled-2x", ltxModelWeights: "bf16" });
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const before = await fs.readFile(DB_FILE(), "utf8");
  let workerStarts = 0, claims = 0;
  await assert.rejects(
    enqueueRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" }, {
      startGpuWorker() { workerStarts++; },
      beforePersistShotClaim() { claims++; },
    }),
    (error) => {
      assert.equal(error.status, 409, error.message);
      assert.match(error.message, /only on the DGX Spark/);
      return true;
    },
  );
  assert.equal(workerStarts, 0);
  assert.equal(claims, 0);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE project_id = ?").get(project.id).count, 0);
  assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "the shot's pin is not rewritten: the weights move it at resolution");
});

function receiptWith(artifacts) {
  return { links: { "workflow-package": { latestEvent: { payload: { modelManifest: { artifacts } } } } } };
}

test("a take says which weights made it from its own receipt's manifest, and says nothing it cannot read", () => {
  const int8 = takeModelWeightsFromReceipt(receiptWith([
    { role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors" },
    { role: "latent-spatial-upscaler", locator: "latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors" },
    { role: "text-encoder", locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors" },
    { role: "video-vae", locator: "vae/ltx-2.5-video-vae-bf16.safetensors" },
  ]));
  assert.deepEqual(int8, {
    weights: "int8",
    transformer: "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
    textEncoder: "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  }, "the BF16 VAEs and upscaler every lane loads do not make an INT8 take BF16");
  assert.equal(takeModelWeightsFromReceipt(receiptWith([
    { role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors" },
    { role: "text-encoder", locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors" },
  ]))?.weights, "bf16");
  assert.equal(takeModelWeightsFromReceipt(receiptWith([
    { role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors" },
    { role: "text-encoder", locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors" },
  ]))?.weights, "mixed");
  assert.equal(takeModelWeightsFromReceipt(receiptWith([{ role: "text-encoder", locator: "text_encoders/qwen.safetensors" }])), null, "a still's receipt");
  assert.equal(takeModelWeightsFromReceipt(receiptWith([{ role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-distilled.safetensors" }])), null);
  assert.equal(takeModelWeightsFromReceipt({}), null);
  assert.equal(takeModelWeightsFromReceipt(null), null);
  assert.equal(ltxPackageModelWeights(BF16), "bf16");
  assert.equal(ltxPackageModelWeights(INT8), "int8");
});
