/**
 * EVERY CHECKPOINT BECOMES A CANDIDATE ADAPTER (Training Studio B16, issue
 * #181): the runner, in its poll loop as each checkpoint lands and at the
 * settle for the final one, hands it to the adapter registry's own import
 * with the run's provenance. A refusal is recorded beside the checkpoint and
 * never stops training. The real supervisor over the fake trainer under the
 * fake Spark install.
 *
 * What is held:
 *   1. with the import stubbed: one call per checkpoint (10, 20 and the
 *      final), each naming the file by its path under the trainers directory,
 *      the subject, the trigger as typed, the LTX 2.5 22B family, the base the
 *      preflight verified, the run, the step (the final is the recipe's last),
 *      the dataset and recipe digests, and the SHA-256 the Cockpit hashed;
 *      the first refused, the others candidates; training completes and the
 *      live read shows both;
 *   2. with the REAL import: the fake install's base is not a transformer
 *      the Cockpit pins, so every checkpoint is refused by the import route's
 *      own parse (which the runner goes through: `importAdapter` alone trusts
 *      its request), and the run still completes.
 *
 * Break-tested 2026-09-28, each by hand, seen red, restored:
 *   - the runner letting an import error escape (no catch around it): tests 1
 *     and 2 fail (the attempt fails instead of completing);
 *   - the runner calling `importAdapter` without `parseAdapterImportRequest`:
 *     test 2 fails (an unpinned base reaches the import, refused only later as
 *     "no-base"; with a base header present it would have been registered).
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
process.env.ZB_TRAINER_OWN_SCOPE = "0";
process.env.COMFY_URL = "http://127.0.0.1:9";
const fx = await import("./training-fixtures.mjs");
const install = await fx.fakeSparkInstall();
// The adapter registry reads checkpoints under the same trainers directory the runs live in (as on the Spark).
process.env.COCKPIT_TRAINERS_DIR = install.trainers;
const { writeClip } = await import("./lab-media-fixtures.mjs");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const { cockpitDb } = await import("@/lib/server/sqlite");
const { createCharacter } = await import("@/lib/projects/character-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const training = await import("@/lib/training/training-job-server");
const { AdapterImportError } = await import("@/lib/adapters/adapter-import-server");
const processes = await import("@/lib/training/trainer-process-server");
const { readTrainingRunForWrite, writeTrainingRunRecord } = await import("@/lib/training/training-run-store");
const { LTX25_LAB_DEV_MODEL_DEPENDENCIES } = await import("@/lib/comfy/ltx25-lab-packages");
/** The dev INT8 transformer's pin (what models.tsv holds on the Spark; the fake install's stand-in file cannot hash to it). */
const DEV_INT8_SHA256 = LTX25_LAB_DEV_MODEL_DEPENDENCIES[0].sha256;
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const setsRoute = await import("@/app/api/training/sets/route");
const itemsRoute = await import("@/app/api/training/sets/[setId]/items/route");
const runsRoute = await import("@/app/api/training/runs/route");
const liveRoute = await import("@/app/api/training/runs/[runId]/live/route");

const WORKER = "gpu";
const OWNER = "adapter-candidates-worker";
let generation = 0;
before(() => {
  generation = jobs.bootWorkerGeneration(WORKER);
});
const json = (body) => new Request("http://localhost/api/training", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (params) => ({ params: Promise.resolve(params) });
const DEPS = (extra) => ({
  heartbeatMs: 100, pollMs: 40, slotWaitMs: 50, readComfyAfter: async () => ({ policy: "studio" }),
  prepare: async (input) => ({
    requirementId: "external-trainer", planner: { action: "released", waitedMs: 0 },
    comfyRestart: { id: "restart-1", phase: "verified", policy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: new Date().toISOString() }, setBy: "hand", seconds: 1, issuedAt: new Date().toISOString(), verifiedAt: new Date().toISOString() },
    host: { availableGiB: 101.5, neededGiB: 81, frames: input.frames, waitedMs: 0 },
  }),
  ...extra,
});

function clearLedger() {
  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE kind = 'training'").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'ltx-slot'").run();
}

async function startedRun() {
  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const set = (await (await setsRoute.POST(json({ subjectId: character.id, trigger: "bndwdth" }))).json()).set;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const labRun = randomUUID();
  const at = new Date().toISOString();
  cockpitDb().prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at) VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`).run(labRun, labRun, at, at);
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?").run(JSON.stringify({ workflowPackageOutput: { ref: clip.ref, sha256: clip.sha256, byteLength: clip.byteLength, mediaKind: "video" } }), at, at, labRun);
  cockpitDb().prepare("INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at) VALUES (?, 't2v', 'fixture', ?, 'a world', 1, ?, ?)").run(labRun, "0".repeat(64), at, at);
  await itemsRoute.POST(json({ kind: "take-frame", runId: labRun, frame: 12, caption: "bndwdth, close, neon light" }), ctx({ setId: set.setId }));
  const response = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30" }));
  assert.equal(response.status, 202);
  return (await response.json()).run;
}

test("1. one import per checkpoint with the run's provenance; a refusal is recorded and training goes on", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.05 });
  try {
    const run = await startedRun();
    const calls = [];
    const importAdapter = async (request) => {
      calls.push(request);
      if (request.checkpointStep === 10) throw new AdapterImportError("key-map", "2 keys do not map onto the dev INT8 base.", 422);
      return { adapter: { sha256: request.expectedSha256, state: "candidate" }, alreadyRegistered: false };
    };
    // The preflight verified the fake install's stand-in base; name the pinned dev INT8 in its place, as the Spark's record would.
    const launch = async (input) => {
      const launched = await processes.launchTrainerSupervisor(input);
      const current = readTrainingRunForWrite(run.runId);
      const record = structuredClone(current.record);
      record.preflight.base.files.find((file) => file.role === "ltx-transformer").sha256 = DEV_INT8_SHA256;
      writeTrainingRunRecord(run.runId, current.status, record);
      return launched;
    };
    const job = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, DEPS({ importAdapter, launch }));
    assert.equal(jobs.getJob(job.id).status, "succeeded", jobs.getJob(job.id).lastError);

    const record = training.readTrainingRunView(run.runId).run.record;
    const base = record.preflight.base.files.find((file) => file.role === "ltx-transformer").sha256;
    assert.equal(base, DEV_INT8_SHA256);
    // Whether the poll loop or the settle imported each one depends on timing; each is imported once, in step order.
    assert.deepEqual(calls.map((call) => call.path), ["lora_000000010.safetensors", "lora_000000020.safetensors", "lora.safetensors"].map((file) => path.posix.join("runs", run.runId, "output", "lora", file)));
    for (const call of calls) {
      assert.deepEqual({ ...call, path: undefined, checkpointStep: undefined, expectedSha256: undefined }, {
        path: undefined, subject: "Bandwidth", trigger: "bndwdth", engineFamily: "ltx25-22b", baseSha256: base, trainingRunId: run.runId,
        checkpointStep: undefined, datasetSha256: run.setDigest, recipeSha256: run.recipeDigest, expectedSha256: undefined,
      });
    }
    assert.deepEqual(calls.map((call) => call.checkpointStep), [10, 20, 30], "the final checkpoint is the recipe's last step");
    const bySha = new Map(record.checkpoints.map((checkpoint) => [checkpoint.file, checkpoint]));
    assert.deepEqual(calls.map((call) => call.expectedSha256), calls.map((call) => bySha.get(path.basename(call.path)).sha256), "the SHA-256 the Cockpit hashed");
    assert.deepEqual(bySha.get("lora_000000010.safetensors").adapter, { refused: { code: "key-map", message: "2 keys do not map onto the dev INT8 base." } });
    assert.equal(bySha.get("lora_000000020.safetensors").adapter.state, "candidate");
    assert.equal(bySha.get("lora.safetensors").adapter.state, "candidate");
    const live = await (await liveRoute.GET(new Request(`http://localhost/api/training/runs/${run.runId}/live`), ctx({ runId: run.runId }))).json();
    assert.deepEqual(live.checkpoints.map((checkpoint) => [checkpoint.file, checkpoint.adapter && ("refused" in checkpoint.adapter ? checkpoint.adapter.refused.code : checkpoint.adapter.state)]), [
      ["lora_000000010.safetensors", "key-map"], ["lora_000000020.safetensors", "candidate"], ["lora.safetensors", "candidate"],
    ]);
  } finally {
    delete process.env.FAKE_AITK;
    clearLedger();
  }
});

test("2. the real import: a base the Cockpit does not pin is refused in the import's words, and the run completes", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.02 });
  try {
    const run = await startedRun();
    const job = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, DEPS({}));
    assert.equal(jobs.getJob(job.id).status, "succeeded", jobs.getJob(job.id).lastError);
    const record = training.readTrainingRunView(run.runId).run.record;
    assert.equal(record.checkpoints.length, 3);
    for (const checkpoint of record.checkpoints) {
      assert.equal(checkpoint.adapter.refused.code, "invalid-request");
      assert.match(checkpoint.adapter.refused.message, /baseSha256 must be the SHA-256 of an LTX 2\.5 22B transformer the cockpit pins/);
    }
  } finally {
    delete process.env.FAKE_AITK;
    clearLedger();
  }
});
