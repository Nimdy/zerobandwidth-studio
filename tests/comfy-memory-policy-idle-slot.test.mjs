/**
 * THE IDLE RETURN'S HEAVY SLOT, AGAINST THE REAL LOCK (DGX Spark, 2026-09-26).
 *
 * Returning ComfyUI to studio while the GPU worker is idle holds the shared
 * heavy slot with NO ledger row behind it. Three things follow, and each is
 * driven here through the real `gpu-busy` reservations, the real sqlite slot
 * (`ltx-lock`) and the real worker-generation table in the isolated database
 * tests/setup.mjs gives every file; nothing about the lock is injected:
 *
 *   - the maintenance reservation and "no GPU-class row is active" are one
 *     fact, so a queued or claimed Run keeps the idle return out, and a Run
 *     enqueued once the return holds the slot waits for it;
 *   - when Next dies half way through the return, the next worker generation
 *     takes the slot over once the dead one's heartbeat has been silent for a
 *     minute, instead of every GPU Run waiting out the twenty-minute stale
 *     window; a return still heartbeating, or one of the current generation,
 *     is never taken over;
 *   - a switch in flight is a GPU row in /api/queue, so the check before a
 *     sync sees it.
 *
 * Break-tested 2026-09-26, each mutation against the test named:
 *   - deleting the "no GPU-class row" guard fails "one fact";
 *   - replacing the idle holder regardless of its heartbeat fails "still
 *     heartbeating";
 *   - replacing it regardless of the worker generation fails "the current
 *     generation";
 *   - removing the takeover from the worker's reservation fails "the next
 *     generation";
 *   - removing the switch rows from the queue snapshot fails "a GPU row".
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const gpuBusy = await import("@/lib/projects/gpu-busy");
const lock = await import("@/lib/comfy/ltx-lock");
const jobs = await import("@/lib/projects/gpu-job-store");
const residency = await import("@/lib/projects/model-residency");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const queueAdmin = await import("@/lib/projects/queue-admin");
const { summarizeLabQueue } = await import("@/lib/lab/lab-queue");
const { cockpitDb } = await import("@/lib/server/sqlite");

const D0 = policy.comfyMemoryPolicyFromArgv(["main.py", "--lowvram", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const COCKPIT = { setBy: "cockpit", switchId: "s-bf16", unitPolicy: "d0" };
const GPU = gpuBusy.GPU_WORKER_NAME;

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches')").run();
});

function insertJob({ id, kind = "render-stage", status = "queued", jobClass = "gpu", owner = null, generation = null, shot = true }) {
  const nowIso = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, lease_owner, lease_expires_at, worker_generation, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'p-idle-slot', ?, ?, '{}', '{}', ?, ?, ?, ?, ?)`,
  ).run(
    id, kind, jobClass, status, shot ? `${id}-shot` : null, kind === "render-stage" ? "clip" : null,
    owner, owner ? new Date(Date.now() + 3_600_000).toISOString() : null, generation, nowIso, nowIso,
  );
  return id;
}

/** A shot Run claimed by the GPU worker of `generation`, and the fence it reserves the slot under. */
function claimedRun(id, generation, owner = `owner-${generation}`) {
  insertJob({ id, status: "running", owner, generation });
  return {
    reserve: (nowMs) => gpuBusy.reserveHeavyGpuForWorker(id, `Shot render · ${id}`, nowMs, `worker:${id}:${generation}:${owner}`, { workerName: GPU, owner, generation }),
  };
}

test("one fact: a queued or claimed GPU Run keeps the idle return out of the slot, and a Run enqueued after it took the slot waits", () => {
  const owner = "comfy-policy:idle:1:test";
  for (const blocking of [
    { id: "queued-clip", kind: "render-stage", status: "queued" },
    { id: "queued-other", kind: "lab-effect", status: "queued", shot: false },
    { id: "claimed-other", kind: "lab-effect", status: "claimed", shot: false },
  ]) {
    cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
    insertJob(blocking);
    const refused = gpuBusy.reserveHeavyGpuForMaintenance(owner, "ComfyUI memory mode · return to studio");
    assert.equal(refused.admitted, false, `${blocking.status} ${blocking.kind}`);
    assert.match(refused.reason, /maintenance waits for an idle ledger/);
    assert.equal(lock.ltxSlotSnapshot(), null, "and the slot is left unclaimed");
  }
  /* A CPU row is not GPU work. */
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  insertJob({ id: "cpu-row", kind: "character-description", status: "queued", jobClass: "cpu", shot: false });
  const admitted = gpuBusy.reserveHeavyGpuForMaintenance(owner, "ComfyUI memory mode · return to studio");
  assert.equal(admitted.admitted, true, admitted.reason);
  assert.equal(lock.ltxSlotSnapshot().promptId, owner);

  /* A Run that arrives now waits for the slot, like any other. */
  const generation = jobs.bootWorkerGeneration(GPU);
  const run = claimedRun("arrived-after", generation);
  const waiting = run.reserve(Date.now());
  assert.equal(waiting.admitted, false);
  assert.match(waiting.reason, /ComfyUI memory mode · return to studio/);
  admitted.lease.release();
  assert.equal(run.reserve(Date.now()).admitted, true, "and takes it once the return lets go");
});

/**
 * Start the real idle return with the real reservation, and let its process
 * "die" inside the switch: the switch never returns, the heartbeat never beats.
 */
async function idleReturnThatDies(generation) {
  let entered;
  const inSwitch = new Promise((resolve) => {
    entered = resolve;
  });
  void residency.settleIdleComfyMemoryPolicy(generation, {
    profileId: () => "dgx-spark",
    readOwnership: () => COCKPIT,
    activeLedgerJobs: () => [],
    activeDrivers: () => [],
    readPolicy: async () => D0,
    readSwitches: () => [],
    heartbeat: () => ({ stop() {} }),
    switchPolicy: () => {
      entered();
      return new Promise(() => {});
    },
    deadLetter: (site, error) => assert.fail(`${site}: ${error}`),
    owner: "dead-process",
  });
  await inSwitch;
  const holder = lock.ltxSlotSnapshot();
  assert.equal(holder.promptId, `comfy-policy:idle:${generation}:dead-process`, "the return holds the slot under its generation");
  return holder;
}

test("the next generation takes over an idle return whose process died, once its heartbeat is a minute silent", async () => {
  const dead = jobs.bootWorkerGeneration(GPU);
  const holder = await idleReturnThatDies(dead);
  const t0 = holder.heartbeatAt;
  /* Next restarts: a new worker generation boots. */
  const next = jobs.bootWorkerGeneration(GPU);
  const run = claimedRun("after-crash", next);
  assert.equal(run.reserve(t0 + 30_000).admitted, false, "thirty seconds of silence is not yet a dead process");
  const taken = run.reserve(t0 + gpuBusy.IDLE_POLICY_RETURN_SILENCE_MS + 1_000);
  assert.equal(taken.admitted, true, taken.reason);
  assert.equal(lock.ltxSlotSnapshot().promptId, `worker:after-crash:${next}:owner-${next}`, "a minute, not twenty");
  taken.lease.release();

  /* The next idle return and a direct route are not stranded either. */
  for (const claim of [
    (nowMs) => gpuBusy.reserveHeavyGpuForMaintenance(`comfy-policy:idle:${next}:live-process`, "ComfyUI memory mode · return to studio", nowMs),
    (nowMs) => gpuBusy.reserveDirectHeavyGpu("direct:variation", "Variation", nowMs),
  ]) {
    cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
    lock.claimLtxSlotGuarded(`comfy-policy:idle:${dead}:dead-process`, "ComfyUI memory mode · return to studio", t0);
    assert.equal(claim(t0 + 30_000).admitted, false);
    const reclaimed = claim(t0 + gpuBusy.IDLE_POLICY_RETURN_SILENCE_MS + 1_000);
    assert.equal(reclaimed.admitted, true, reclaimed.reason);
    reclaimed.lease.release();
  }
});

test("an idle return still heartbeating is never taken over, even by a newer generation (a reloaded module still running its switch)", async () => {
  const old = jobs.bootWorkerGeneration(GPU);
  const holder = await idleReturnThatDies(old);
  const t0 = holder.heartbeatAt;
  const next = jobs.bootWorkerGeneration(GPU);
  const run = claimedRun("behind-live-switch", next);
  /* The old copy's timer still beats. */
  assert.equal(lock.renewLtxSlot(holder.promptId, t0 + 50_000), true);
  assert.equal(run.reserve(t0 + 61_000).admitted, false, "eleven seconds since its last beat");
  assert.equal(run.reserve(t0 + 50_000 + gpuBusy.IDLE_POLICY_RETURN_SILENCE_MS + 1_000).admitted, true, "and a minute after it stops");
});

test("an idle return of the current generation is never taken over: its own worker is the one still running it", async () => {
  const current = jobs.bootWorkerGeneration(GPU);
  const holder = await idleReturnThatDies(current);
  const run = claimedRun("same-generation", current);
  const refused = run.reserve(holder.heartbeatAt + 5 * 60_000);
  assert.equal(refused.admitted, false, "silent, but no new worker has booted: nothing says the process is gone");
  assert.match(refused.reason, /ComfyUI memory mode · return to studio/);
});

test("a switch in flight is a GPU row in /api/queue with no stop switch, and leaves the list when it closes", async () => {
  const begun = server.beginComfyPolicySwitch({ from: "d0", to: "studio", reason: "idle-return", jobId: null, liveId: "d0", nowMs: Date.now() });
  const snapshot = await queueAdmin.renderQueueSnapshot();
  const row = snapshot.items.find((item) => item.resourceId === begun.switchId);
  assert.ok(row, "listed while it restarts ComfyUI, with no ledger row behind it");
  assert.deepEqual(
    { kind: row.kind, status: row.status, jobClass: row.jobClass, resourceType: row.resourceType, stoppable: row.stoppable, jobId: row.jobId, shotLabel: row.shotLabel },
    { kind: "ComfyUI memory-mode switch", status: "running", jobClass: "gpu", resourceType: "comfy-policy-switch", stoppable: false, jobId: undefined, shotLabel: "d0 to studio · back to studio while idle" },
  );
  assert.equal(summarizeLabQueue({ items: [row], comfyReachable: true }).card, "busy", "a runner waiting for the card waits for it");

  server.closeComfyPolicySwitch(begun.switchId, { phase: "verified", detail: "--gpu-only", nowMs: Date.now() });
  const after = await queueAdmin.renderQueueSnapshot();
  assert.equal(after.items.some((item) => item.resourceType === "comfy-policy-switch"), false);

  /* An `issued` entry past the in-flight TTL belongs to a process that stopped: not a switch in flight. */
  server.beginComfyPolicySwitch({ from: "studio", to: "d0", reason: "bf16-ltx", jobId: "gone", liveId: "studio", nowMs: Date.now() - policy.SWITCH_INFLIGHT_TTL_MS - 1_000 });
  const stale = await queueAdmin.renderQueueSnapshot();
  assert.equal(stale.items.some((item) => item.resourceType === "comfy-policy-switch"), false);
});
