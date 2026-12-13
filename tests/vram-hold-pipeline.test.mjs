/**
 * THE VRAM HOLD ON THE REAL GPU PIPELINE (2026-09-06 freeze).
 *
 * A test that injects `vramClaimable: async () => false` into
 * `runGpuWorkerIteration` is a false flag: it never writes `cockpit_kv`,
 * never reads a job row, and would stay green if prepareHeavy stopped
 * marking the hold. The freeze was Qwen refuse then the worker claiming
 * the next LTX clip from the ledger. This drives that sequence through
 * the production functions, with ComfyUI I/O as the only fake (AGENTS.md:
 * never POST Comfy from a test, never queue a render the owner did not
 * ask for).
 *
 * Pipeline: prepareHeavyLibraryEngine refuse → cockpit_kv hold →
 * runGpuWorkerIteration's default vramClaimable + claimNextGpuJob +
 * listActiveGpuJobs → the queued clip stays queued.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

process.env.COMFY_URL = "http://127.0.0.1:9";

const GB = 1_073_741_824;

const {
  HEAVY_LIBRARY_MIN_FREE,
  prepareHeavyLibraryEngine,
  readVramHold,
  clearVramHold,
} = await import("@/lib/projects/model-residency");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { runGpuWorkerIteration } = await import("@/lib/projects/render-job-server");

function comfyGauge(readings) {
  return {
    assertComfyQueueSafe: async () => undefined,
    freeComfyMemory: async () => undefined,
    waitForVramHeadroom: async () => readings.shift() ?? null,
    markResidentEngine: () => undefined,
    recordColdStart: () => undefined,
  };
}

function insertQueuedClip(id) {
  const now = new Date().toISOString();
  cockpitDb()
    .prepare(
      `INSERT INTO cockpit_jobs (
        id, kind, job_class, status, project_id, shot_id, stage,
        parent_id, payload_json, result_json, created_at, updated_at
      ) VALUES (?, 'render-stage', 'gpu', 'queued', ?, ?, 'clip',
        NULL, ?, '{}', ?, ?)`,
    )
    .run(
      id,
      "p-vram-hold-pipeline",
      `s-${id}`,
      JSON.stringify({ engine: "ltx", lane: "ltx-template-reference" }),
      now,
      now,
    );
}

async function iterateWithoutPostingComfy(dispatched) {
  return runGpuWorkerIteration(1, {
    reconcile: async () => ({ activated: 0, failed: 0, held: 0 }),
    run: async (job) => {
      dispatched.push(job.id);
    },
    wait: async () => undefined,
    deadLetter: () => undefined,
  });
}

test("a Qwen VRAM refuse holds the real claim loop so a queued LTX clip is not claimed", async () => {
  clearVramHold();
  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE project_id = 'p-vram-hold-pipeline'").run();

  await assert.rejects(
    prepareHeavyLibraryEngine(comfyGauge([12 * GB, 12 * GB])),
    /needs ~29GB/,
  );
  assert.equal(readVramHold()?.reason, "qwen-vram-refuse");
  assert.equal(readVramHold()?.needFreeBytes, HEAVY_LIBRARY_MIN_FREE);

  const clipId = `clip-${randomUUID().slice(0, 8)}`;
  insertQueuedClip(clipId);
  assert.equal(getJob(clipId)?.status, "queued");

  const dispatched = [];
  assert.equal(await iterateWithoutPostingComfy(dispatched), "waiting");
  assert.deepEqual(dispatched, [], "runGpuJob must not start; that is a GPU POST");
  assert.equal(
    getJob(clipId)?.status,
    "queued",
    "claimNextGpuJob must not have taken the LTX row while the Qwen refuse hold is set",
  );

  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE project_id = 'p-vram-hold-pipeline'").run();
  clearVramHold();
});

test("once the hold is gone, claimNextGpuJob takes the queued clip through the same loop", async () => {
  /*
   * Comfy is on a dead port. With no hold, vramClaimable returns true
   * without talking to Comfy — that is the production short-circuit.
   * The claim itself is the production function on a real row.
   */
  clearVramHold();
  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE project_id = 'p-vram-hold-pipeline'").run();
  const clipId = `clip-${randomUUID().slice(0, 8)}`;
  insertQueuedClip(clipId);

  const dispatched = [];
  assert.equal(await iterateWithoutPostingComfy(dispatched), "worked");
  assert.deepEqual(dispatched, [clipId], "the production claim loop takes the row once the hold is gone");
  assert.notEqual(getJob(clipId)?.status, "queued");

  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE project_id = 'p-vram-hold-pipeline'").run();
});

test("the worker's default vramClaimable is the production function, not a stub", async () => {
  const source = await readFile("lib/projects/render-job-server.ts", "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  assert.match(
    code,
    /const GPU_WORKER_ITERATION_DEPENDENCIES: GpuWorkerIterationDependencies = \{[\s\S]*?vramClaimable,[\s\S]*?claim: claimNextGpuJob/,
    "replacing the default with `async () => true` would make the hold dead on the live loop",
  );
});
