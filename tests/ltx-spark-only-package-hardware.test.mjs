/**
 * THE SPARK-ONLY BF16 PACKAGE OFF THE SPARK (2026-09-14).
 *
 * `ltx25-i2v-two-stage-bf16` is a registered id, so `isLtxPackageId` accepted
 * it as a Shot pin on the 5090, and stage admission then forced an unload and
 * demanded a 32 GiB honest-free floor the 32 GiB card can never meet: a VRAM
 * refusal that leaves a hold behind. The pin is refused when it is set, and a
 * stored one is refused again before any claim, staging or engine preparation.
 * Explicit INT8 pins keep working on both machines; unpinned 5090 resolves to
 * INT8 two-stage and unpinned Spark to BF16, as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { mkProject, mkShot } from "./helpers.mjs";
import { sha256Hex } from "@/lib/comfy/template-parity";
import {
  LTX_PACKAGE_IDS,
  LTX_TWO_STAGE_BF16_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  ltxPackageHardwareRefusal,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { resetRuntimePolicyCache, currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import * as store from "@/lib/projects/store";
import { enqueueRenderStageJob } from "@/lib/projects/render-job-server";
import { queueRenderStage } from "@/lib/projects/render-stage-server";
import { createRenderStageJob } from "@/lib/projects/gpu-job-store";
import { readVramHold } from "@/lib/projects/model-residency";
import { cockpitDb } from "@/lib/server/sqlite";
import { createServerOwnedLtxReferenceChaosIntent } from "@/lib/projects/run-evidence";
import { createLtxReferenceJobSnapshot } from "@/lib/projects/ltx-reference-snapshot";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const shotRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/route");
const shotsRoute = await import("@/app/api/projects/[projectId]/shots/route");

const BF16 = LTX_TWO_STAGE_BF16_PACKAGE_ID;
const INT8 = LTX_TWO_STAGE_PACKAGE_ID;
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

test("only the Spark may run the BF16, Cinemagraph, Slow Motion, bridge and audio-to-video packages; every other package runs on every machine", () => {
  assert.equal(currentRuntimePolicy().id, "rtx5090", "the CPU suite is pinned to the 5090");
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(ltxPackageHardwareRefusal(BF16, machine) ?? "", /only on the DGX Spark/);
  }
  assert.equal(ltxPackageHardwareRefusal(BF16, "dgx-spark"), null);
  const CINEMAGRAPH = "ltx25-i2v-cinemagraph";
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(ltxPackageHardwareRefusal(CINEMAGRAPH, machine) ?? "", /only on the DGX Spark/);
  }
  assert.equal(ltxPackageHardwareRefusal(CINEMAGRAPH, "dgx-spark"), null);
  /*
   * The Slow Motion Control lane (2026-09-21), Spark-only for the same reason as
   * Cinemagraph: its LoRA is installed and byte-verified there and nowhere else,
   * and the lane has never rendered. A producer on the 5090 must not see a
   * method their machine cannot run.
   */
  const SPEED = "ltx25-i2v-speed";
  /*
   * The bridge joins the Spark-only set on the owner's 2026-09-22 decision that
   * the 5090 swim lane is out of scope. It had been parked unselectable by
   * #172's "measured on both machines, or offered on neither", a condition that
   * can never be met while #147 walls the 5090 off.
   */
  const BRIDGE = "ltx25-i2v-bridge";
  /*
   * And the audio lane, on the same decision. Its WEIGHTS are the two-stage
   * lane's own INT8 pair, which the 5090 runs — so this scope is about where the
   * lane is measured and supported, not about a file the other machine lacks.
   */
  const A2V = "ltx25-a2v";
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(ltxPackageHardwareRefusal(A2V, machine) ?? "", /only on the DGX Spark/);
  }
  assert.equal(ltxPackageHardwareRefusal(A2V, "dgx-spark"), null);
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(ltxPackageHardwareRefusal(SPEED, machine) ?? "", /only on the DGX Spark/);
  }
  assert.equal(ltxPackageHardwareRefusal(SPEED, "dgx-spark"), null);
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(ltxPackageHardwareRefusal(BRIDGE, machine) ?? "", /only on the DGX Spark/);
  }
  assert.equal(ltxPackageHardwareRefusal(BRIDGE, "dgx-spark"), null);
  /*
   * The CRF-12 master-encode revisions (2026-09-26) are the Spark's own save of
   * each lane; the 5090 keeps its parents byte for byte and must refuse them.
   */
  const MASTER_ENCODE = LTX_PACKAGE_IDS.filter((candidate) => candidate.endsWith("-crf12"));
  assert.equal(MASTER_ENCODE.length, 7, "six lanes, and the trained-adapter shot lane (2026-11-20)");
  for (const id of MASTER_ENCODE) {
    for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
      assert.match(ltxPackageHardwareRefusal(id, machine) ?? "", /only on the DGX Spark/, `${id} is refused on ${machine}`);
    }
    assert.equal(ltxPackageHardwareRefusal(id, "dgx-spark"), null);
  }
  /*
   * The trained-adapter shot lane (2026-11-20, #181 Phase 9): adapters are trained, registered and rendered on the
   * Spark only, and the 5090 swim lane is out of scope (owner, 2026-09-22).
   */
  const ADAPTER = "ltx25-i2v-two-stage-adapter";
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(ltxPackageHardwareRefusal(ADAPTER, machine) ?? "", /only on the DGX Spark/);
  }
  assert.equal(ltxPackageHardwareRefusal(ADAPTER, "dgx-spark"), null);
  for (const id of LTX_PACKAGE_IDS.filter((candidate) => candidate !== BF16 && candidate !== CINEMAGRAPH && candidate !== SPEED && candidate !== BRIDGE && candidate !== A2V && candidate !== ADAPTER && !MASTER_ENCODE.includes(candidate))) {
    assert.equal(ltxPackageHardwareRefusal(id, "rtx5090"), null, `${id} runs on the 5090`);
    assert.equal(ltxPackageHardwareRefusal(id, "dgx-spark"), null, `${id} runs on the Spark`);
  }
  assert.equal(ltxPackageHardwareRefusal(undefined, "rtx5090"), null);
  assert.equal(ltxPackageHardwareRefusal(null, "rtx5090"), null);
  assert.equal(resolveLtxPackageId({ hardwareProfileId: "rtx5090" }), INT8, "unpinned 5090 stays INT8 two-stage");
  assert.equal(resolveLtxPackageId({ hardwareProfileId: "dgx-spark" }), INT8, "unpinned Spark is INT8 two-stage too: the BF16 pair OOMs on the GB10 (2026-09-14)");
  assert.equal(resolveLtxPackageId({ hardwareProfileId: "dgx-spark", masterEncode: "crf12" }), `${INT8}-crf12`,
    "and with its encode switch on, the same INT8 lane saved at its CRF-12 master encode");
});

test("a new BF16 pin is refused at creation and on edit on the 5090, and nothing is written", async () => {
  const project = await store.createProject({ name: "BF16 off the Spark" });
  const shot = await store.addShot(project.id, { label: "unpinned", prompt: "a shot" });
  const before = await fs.readFile(DB_FILE(), "utf8");

  await assert.rejects(
    store.addShot(project.id, { label: "bf16", prompt: "a shot", ltxPackageId: BF16 }),
    (error) => error instanceof store.LtxPackageHardwareError && /only on the DGX Spark/.test(error.message),
  );
  await assert.rejects(
    store.updateShot(project.id, shot.id, { ltxPackageId: BF16 }),
    (error) => error instanceof store.LtxPackageHardwareError && /only on the DGX Spark/.test(error.message),
  );
  assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "the stored project bytes are unchanged");

  const int8 = await store.updateShot(project.id, shot.id, { ltxPackageId: INT8 });
  assert.equal(int8.ltxPackageId, INT8, "an explicit INT8 pin still saves on the 5090");
  const created = await store.addShot(project.id, { label: "int8", prompt: "a shot", ltxPackageId: INT8 });
  assert.equal(created.ltxPackageId, INT8);
});

test("the shot routes answer a BF16 pin on the 5090 with a plain 409, and store nothing", async () => {
  const project = await store.createProject({ name: "BF16 routes" });
  const shot = await store.addShot(project.id, { label: "unpinned", prompt: "a shot" });
  const before = await fs.readFile(DB_FILE(), "utf8");
  const jsonRequest = (method, body) => new Request("http://sandbox/api/shots", {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const patched = await shotRoute.PATCH(jsonRequest("PATCH", { ltxPackageId: BF16 }), {
    params: Promise.resolve({ projectId: project.id, shotId: shot.id }),
  });
  assert.equal(patched.status, 409, await patched.clone().text());
  assert.match((await patched.json()).error, /only on the DGX Spark/);
  const created = await shotsRoute.POST(jsonRequest("POST", { label: "bf16", prompt: "a shot", ltxPackageId: BF16 }), {
    params: Promise.resolve({ projectId: project.id }),
  });
  assert.equal(created.status, 409, await created.clone().text());
  assert.match((await created.json()).error, /only on the DGX Spark/);
  assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "neither route wrote the project");
  const int8 = await shotRoute.PATCH(jsonRequest("PATCH", { ltxPackageId: INT8 }), {
    params: Promise.resolve({ projectId: project.id, shotId: shot.id }),
  });
  assert.equal(int8.status, 200, await int8.clone().text());
  assert.equal((await int8.json()).shot.ltxPackageId, INT8);
});

test("on the Spark the BF16 pin saves and an explicit INT8 pin still wins", async () => {
  await withProfile("dgx-spark", async () => {
    const project = await store.createProject({ name: "BF16 on the Spark" });
    const shot = await store.addShot(project.id, { label: "bf16", prompt: "a shot", ltxPackageId: BF16 });
    assert.equal(shot.ltxPackageId, BF16);
    const int8 = await store.updateShot(project.id, shot.id, { ltxPackageId: INT8 });
    assert.equal(int8.ltxPackageId, INT8);
    const back = await store.updateShot(project.id, shot.id, { ltxPackageId: BF16 });
    assert.equal(back.ltxPackageId, BF16);
  });
});

test("a stored BF16 pin does not block other edits on the 5090 and can be cleared, never silently rewritten", async () => {
  const shot = { ...mkShot({ id: "stored-bf16-shot" }), ltxPackageId: BF16 };
  const project = mkProject([shot], { id: "stored-bf16", slug: "stored-bf16" });
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const edited = await store.updateShot(project.id, shot.id, { label: "renamed", ltxPackageId: BF16 });
  assert.equal(edited.label, "renamed");
  assert.equal(edited.ltxPackageId, BF16, "the stored pin is kept as it was");
  const cleared = await store.updateShot(project.id, shot.id, { ltxPackageId: null });
  assert.equal(cleared.ltxPackageId ?? null, null);
});

async function openingImageFixture(id) {
  const runId = randomUUID();
  const bytes = Buffer.from(`opening image for ${id}\n`);
  const identity = { sha256: sha256Hex(bytes), byteLength: bytes.length };
  const keyframe = { filename: `${id}.png`, subfolder: "keyframes", type: "output" };
  const frozen = { filename: `ltx_reference_${runId}.png`, subfolder: "", type: "input" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder, keyframe.filename), bytes);
  await fs.writeFile(path.join(process.env.COMFY_INPUT_DIR, frozen.filename), bytes);
  const shot = {
    ...mkShot({ id: `${id}-shot`, prompt: "She turns toward the window.", width: 1536, height: 864, fps: 24, durationSeconds: 5 }),
    keyframe, keyframeRunId: null, ltxPackageId: BF16, ltxRenderBudgetId: "upscaled-2x", motionEngine: "ltx",
  };
  const project = mkProject([shot], { id, slug: id, castPolicy: "none", ltxRenderBudgetId: "upscaled-2x" });
  const current = {
    workflowPackageId: BF16, runId, recordedAt: "2026-09-14T00:00:00.000Z", projectId: project.id, shotId: shot.id,
    prompt: shot.prompt, referenceImage: frozen.filename, seed: shot.seed, outputPrefix: ltxReferenceOutputPrefix(project, shot),
    frozenReferenceSha256: identity.sha256, frozenReferenceByteLength: identity.byteLength,
    promptAuthorship: { version: 1, projectId: project.id, shotId: shot.id, kind: "exact", state: "exact", currentPromptSha256: sha256Hex(shot.prompt) },
  };
  const evidence = createServerOwnedLtxReferenceChaosIntent({ current });
  const snapshot = createLtxReferenceJobSnapshot(project, shot, identity, frozen, evidence, { kind: "shot-keyframe" }, keyframe);
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return { project, shot, snapshot, runId };
}

test("a stored BF16 pin refuses clip admission on the 5090 before any claim, staging or worker start", async () => {
  const { project, shot } = await openingImageFixture("bf16-enqueue");
  const before = await fs.readFile(DB_FILE(), "utf8");
  const inputFiles = await fs.readdir(process.env.COMFY_INPUT_DIR, { recursive: true });
  let workerStarts = 0;
  let claims = 0;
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
  assert.deepEqual(await fs.readdir(process.env.COMFY_INPUT_DIR, { recursive: true }), inputFiles);
  assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "the stored pin is not rewritten");
});

test("an admitted BF16 Run fails closed in the stage worker on the 5090 before the catalog, the engine or a VRAM hold", async (t) => {
  const f = await openingImageFixture("bf16-stage");
  const job = createRenderStageJob({ projectId: f.project.id, shotId: f.shot.id, stage: "clip", lane: "ltx-template-reference", referenceSnapshot: f.snapshot });
  t.mock.method(globalThis, "fetch", () => assert.fail("a Spark-only package must stop before any ComfyUI call"));
  assert.equal(readVramHold(), null);
  await assert.rejects(
    queueRenderStage({
      projectId: f.project.id, shotId: f.shot.id, stage: "clip", lane: "ltx-template-reference",
      trackingPromptId: job.id, referenceSnapshot: f.snapshot, assertLive() {}, assertCanSubmit() {},
      onTemplatePrepared() { assert.fail("must refuse before compilation"); },
      onTemplateSubmitting() { assert.fail("must never submit"); },
      onTemplateAccepted() { assert.fail("must never submit"); },
    }),
    (error) => {
      assert.equal(error.status, 409, error.message);
      assert.match(error.message, /only on the DGX Spark/);
      return true;
    },
  );
  assert.equal(readVramHold(), null, "no VRAM hold is left behind");
});
