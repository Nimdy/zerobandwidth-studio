import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-heavy-admission-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "guardian.db");

const { cockpitDb } = await import("@/lib/server/sqlite");
const {
  gpuBusy,
  reserveDirectHeavyGpu,
  reserveHeavyGpuForWorker,
  withDirectHeavyGpu,
} = await import("@/lib/projects/gpu-busy");
const { ltxInFlight, releaseLtxSlot } = await import("@/lib/comfy/ltx-lock");
const { takeDirectHeavyWatch } = await import("@/lib/projects/direct-heavy-registry");
const { bootWorkerGeneration } = await import("@/lib/projects/gpu-job-store");
const {
  claimHeavyLibrary,
  releaseHeavyLibrary,
  renewHeavyLibrary,
} = await import("@/lib/projects/library-render-lock");

const T0 = 1_000_000;
const STALE_MS = 20 * 60 * 1000;
const QUEUE_IDLE = async () => ({ safe: true });

function insertGpuJob(id, kind, status) {
  const ts = new Date(T0).toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (
      id, kind, job_class, status, project_id, shot_id, stage,
      payload_json, result_json, created_at, updated_at
    ) VALUES (?, ?, 'gpu', ?, 'project', ?, 'clip', '{}', '{}', ?, ?)`,
  ).run(id, kind, status, `shot-${id}`, ts, ts);
}

function deleteJob(id) {
  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(id);
}

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("queued render-stage and render-chain rows block direct-heavy admission", async () => {
  for (const kind of ["render-stage", "render-chain"]) {
    const id = `queued-${kind}`;
    insertGpuJob(id, kind, "queued");
    let ran = false;

    assert.match(gpuBusy() ?? "", /shot render/i);
    const result = await withDirectHeavyGpu(
      "Test effect",
      async () => {
        ran = true;
        return "unreachable";
      },
      { ownerId: `direct-${kind}`, nowMs: T0, inspectQueueSafety: QUEUE_IDLE },
    );

    assert.equal(result.admitted, false);
    assert.equal(ran, false);
    assert.equal(ltxInFlight(T0), null);
    deleteJob(id);
  }
});

test("direct-heavy work owns the slot before its callback and hands it to the prompt", async () => {
  const result = await withDirectHeavyGpu(
    "Water effect",
    async (lease) => {
      assert.equal(ltxInFlight(T0)?.promptId, "direct-water");
      lease.handoff("comfy-water");
      assert.equal(ltxInFlight(T0)?.promptId, "comfy-water");
      return 42;
    },
    {
      ownerId: "direct-water",
      nowMs: T0,
      startAttachedPromptWatch: () => {},
      inspectQueueSafety: QUEUE_IDLE,
    },
  );

  assert.deepEqual(result, { admitted: true, value: 42 });
  assert.equal(ltxInFlight(T0)?.promptId, "comfy-water");
  takeDirectHeavyWatch("comfy-water");
  releaseLtxSlot("comfy-water");
});

test("direct-heavy failure requests cancellation but retains the slot for terminal observation", async () => {
  const cancelled = [];
  const watched = [];
  await assert.rejects(
    withDirectHeavyGpu(
      "Pose transfer",
      async (lease) => {
        lease.handoff("comfy-pose");
        lease.accept("comfy-pose");
        throw new Error("record persistence failed");
      },
      {
        ownerId: "direct-pose",
        nowMs: T0,
        cancelAttachedPrompt: async (promptId) => cancelled.push(promptId),
        startAttachedPromptWatch: (input) => watched.push(input),
        inspectQueueSafety: QUEUE_IDLE,
      },
    ),
    /record persistence failed/,
  );

  assert.deepEqual(cancelled, ["comfy-pose"]);
  assert.equal(ltxInFlight(T0)?.promptId, "comfy-pose");
  assert.equal(watched[0]?.promptId, "comfy-pose");
  takeDirectHeavyWatch("comfy-pose");
  releaseLtxSlot("comfy-pose");
});

test("direct-heavy failure before queueing also releases the reservation", async () => {
  await assert.rejects(
    withDirectHeavyGpu(
      "Ingredients",
      async () => {
        throw new Error("model preparation failed");
      },
      { ownerId: "direct-ingredients", nowMs: T0, inspectQueueSafety: QUEUE_IDLE },
    ),
    /model preparation failed/,
  );
  assert.equal(ltxInFlight(T0), null);
});

test("an exact durable pre-prompt owner can renew immediately after restart", async () => {
  const ownerId = `semantic-qa:run:${"a".repeat(64)}`;
  const first = reserveDirectHeavyGpu(ownerId, "Semantic QA", T0);
  assert.equal(first.admitted, true);

  const intruder = await withDirectHeavyGpu(
    "Another semantic request",
    async () => "unreachable",
    {
      ownerId: `semantic-qa:other:${"b".repeat(64)}`,
      nowMs: T0 + 500,
      renewExistingOwner: true,
      inspectQueueSafety: QUEUE_IDLE,
    },
  );
  assert.equal(intruder.admitted, false, "renewal must never replace another owner");

  const resumed = await withDirectHeavyGpu(
    "Semantic QA · CPU/RAM",
    async () => {
      assert.equal(ltxInFlight(T0 + 1_000)?.promptId, ownerId);
      return "resumed";
    },
    {
      ownerId,
      nowMs: T0 + 1_000,
      renewExistingOwner: true,
      inspectQueueSafety: QUEUE_IDLE,
    },
  );

  assert.deepEqual(resumed, { admitted: true, value: "resumed" });
  assert.equal(ltxInFlight(T0 + 1_000), null);
});

test("a manual Comfy queue blocks after atomic slot claim and releases without running", async () => {
  let ran = false;
  const result = await withDirectHeavyGpu(
    "Manual queue guard",
    async () => {
      ran = true;
    },
    {
      ownerId: "direct-manual-guard",
      nowMs: T0,
      inspectQueueSafety: async () => ({ safe: false, reason: "manual prompt active" }),
    },
  );
  assert.deepEqual(result, { admitted: false, reason: "manual prompt active" });
  assert.equal(ran, false);
  assert.equal(ltxInFlight(T0), null);
});

test("the worker can acquire despite later queued jobs and renewal prevents 20-minute expiry", () => {
  insertGpuJob("worker-job", "render-stage", "running");
  insertGpuJob("later-job", "render-chain", "queued");

  const reservation = reserveHeavyGpuForWorker(
    "worker-job",
    "Shot worker",
    T0,
  );
  assert.equal(reservation.admitted, true);
  assert.equal(ltxInFlight(T0)?.promptId, "worker-job");

  assert.equal(reservation.lease.renew(T0 + 15 * 60 * 1000), true);
  assert.equal(
    ltxInFlight(T0 + STALE_MS + 1)?.promptId,
    "worker-job",
    "a live heartbeat, not original start time, controls stale expiry",
  );

  reservation.lease.release();
  deleteJob("worker-job");
  deleteJob("later-job");
});

test("a new worker generation atomically replaces only its prior same-job slot owner", () => {
  insertGpuJob("generation-job", "render-stage", "running");
  const generation1 = bootWorkerGeneration("gpu-generation-test");
  cockpitDb().prepare(
    `UPDATE cockpit_jobs SET lease_owner = ?, worker_generation = ?, lease_expires_at = ? WHERE id = ?`,
  ).run("worker-one", generation1, new Date(T0 + 60_000).toISOString(), "generation-job");
  const first = reserveHeavyGpuForWorker(
    "generation-job",
    "Generation one",
    T0,
    `worker:generation-job:${generation1}:worker-one`,
    { workerName: "gpu-generation-test", owner: "worker-one", generation: generation1 },
  );
  assert.equal(first.admitted, true);

  const generation2 = bootWorkerGeneration("gpu-generation-test");
  cockpitDb().prepare(
    `UPDATE cockpit_jobs SET lease_owner = ?, worker_generation = ?, lease_expires_at = ? WHERE id = ?`,
  ).run("worker-two", generation2, new Date(T0 + 60_000).toISOString(), "generation-job");
  const second = reserveHeavyGpuForWorker(
    "generation-job",
    "Generation two",
    T0 + 1,
    `worker:generation-job:${generation2}:worker-two`,
    { workerName: "gpu-generation-test", owner: "worker-two", generation: generation2 },
  );
  assert.equal(second.admitted, true);
  assert.equal(ltxInFlight(T0 + 1)?.promptId, `worker:generation-job:${generation2}:worker-two`);

  first.lease.release();
  assert.equal(
    ltxInFlight(T0 + 1)?.promptId,
    `worker:generation-job:${generation2}:worker-two`,
    "stale exact release cannot erase the successor",
  );
  second.lease.release();
  deleteJob("generation-job");
});

test("active Demucs rows block both direct and worker heavy admission", async () => {
  insertGpuJob("audio-live", "audio-separation", "running");
  const direct = await withDirectHeavyGpu(
    "Effect",
    async () => "nope",
    { ownerId: "direct-during-audio", nowMs: T0, inspectQueueSafety: QUEUE_IDLE },
  );
  assert.equal(direct.admitted, false);

  insertGpuJob("worker-during-audio", "render-stage", "running");
  const worker = reserveHeavyGpuForWorker("worker-during-audio", "Worker", T0);
  assert.equal(worker.admitted, false);
  deleteJob("worker-during-audio");
  deleteJob("audio-live");
});

test("heavy-library claims use the same atomic queued-job guard and heartbeat", () => {
  insertGpuJob("queued-for-library", "render-stage", "queued");
  const blocked = claimHeavyLibrary("char", "nova", "Character views");
  assert.equal(blocked.claimed, false);
  assert.equal(ltxInFlight(Date.now()), null);
  deleteJob("queued-for-library");

  const claimed = claimHeavyLibrary("char", "nova", "Character views");
  assert.equal(claimed.claimed, true);
  const held = ltxInFlight(Date.now());
  assert.equal(held?.promptId, "library:char:nova");
  assert.equal(renewHeavyLibrary("char", "nova"), true);
  assert.equal(claimHeavyLibrary("char", "nova", "Duplicate").claimed, false);
  releaseHeavyLibrary("char", "nova");
});



test("guardian watchers retain ownership on transport uncertainty", async () => {
  /*
   * The Qwen-poller half of this test lost both its subjects on 2026-08-23: the
   * legacy character-shot and character-look render routes. They polled ComfyUI
   * directly, and the property asserted was that they used
   * `observePromptForTerminalSettlement` rather than `getRenderStatus`, so a
   * transport hiccup could not make them drop a slot they still owned.
   *
   * The durable watchers below carry the same property and still assert it. An
   * empty loop would have passed silently, which is why the loop went rather
   * than being left iterating nothing.
   */
  for (const relativePath of [
    "lib/projects/heavy-library-watcher.ts",
    "lib/projects/direct-heavy-watcher.ts",
  ]) {
    const source = await readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
    assert.match(source, /observePromptForSafeStop/);
    assert.doesNotMatch(source, /getRenderStatus/);
  }

  /*
   * A third assertion read the legacy character-shot route and pinned its
   * "Transport uncertainty is not terminal authority" catch block. That route
   * went on 2026-08-23; the two durable watchers above carry the same rule and
   * still assert it.
   */
});

/*
 * "the Qwen library routes have no check-then-claim admission" was retired on
 * 2026-08-23. Both routes it read are deleted: characters/[id]/shots and
 * characters/[id]/looks/[lookId]/render. It asserted each claimed the heavy
 * library, queued by id, prepared the engine, and never consulted a `gpuBusy`
 * read (the check-then-claim race this whole file exists to forbid).
 *
 * The rule itself is not weakened. It is asserted for every surviving heavy
 * route by the closed set in scripts/scan-comfy-submitters.mjs and by the
 * admission tests above; these two routes simply have no admission left to
 * check.
 */
