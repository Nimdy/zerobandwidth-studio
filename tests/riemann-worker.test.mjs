// The riemann-task executor on the shared GPU worker: claimability, lane reservations, write-ahead launch and
// reattach-never-relaunch recovery, fencing, confirmed cancellation and the verify-before-publish gate. The child
// process is replaced by a faithful in-process stub that does exactly what the provider does (reads job.json, writes
// output.zre with the real container encoder and result.json); store, ledger, storage and decoding are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFile, readFile } from "node:fs/promises";
import path from "node:path";

const jobs = await import("@/lib/projects/gpu-job-store");
const busy = await import("@/lib/projects/gpu-busy");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobServer = await import("@/lib/riemann/job-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const executor = await import("@/lib/riemann/execution-server");
const { RiemannResourceRefusal } = await import("@/lib/projects/model-residency");
const { encodeZre, decodeZre } = await import("@/lib/riemann/container/index");

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };

async function publishInput(bytes) {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}

async function admitPack(bytes = Buffer.from(`riemann worker ${randomUUID()} `.repeat(200)), codec = { codecId: "zstd/v1", level: 3 }) {
  const artifact = await publishInput(bytes);
  const { run } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec }, `run-${randomUUID()}`, HOST);
  return { run, bytes, artifact };
}

function context(workerName = "riemann-worker-test") {
  return { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 60_000 };
}

function expireLease(jobId) {
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(jobId);
}

/** The provider, faithfully: read the descriptor the executor wrote, encode the input with the real encoder. */
async function provide(attemptDir, { substitute = null } = {}) {
  const job = JSON.parse(await readFile(path.join(attemptDir, "job.json"), "utf8"));
  let source = await readFile(job.input.path);
  let digest = job.input.sha256;
  if (substitute) { source = substitute; digest = sha(substitute); }
  const parts = [];
  await encodeZre([source], { codec: job.codec.codec, level: job.codec.level ?? undefined, chunkTarget: Number(job.codec.chunkRawBytes), originalBytes: BigInt(source.length), originalSha256: digest }, (b) => { parts.push(Buffer.from(b)); });
  const out = Buffer.concat(parts);
  await writeFile(path.join(attemptDir, job.output), out, { flag: "wx" });
  await writeFile(path.join(attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: job.launchToken, operation: job.operation, output: { name: job.output, byteLength: String(out.length) }, summary: { kind: "pack" }, elapsedNanoseconds: "1000", peakRssBytes: "4096" }));
}

function fakeIdentity(input) {
  return { pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
}

function deps(extra = {}) {
  const counters = { launches: 0, released: 0, terminated: [] };
  return {
    counters,
    overrides: {
      reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => { counters.released += 1; } } }),
      prepare: async () => prepared,
      sleep: async () => {},
      pollMs: 1,
      startGraceMs: 0,
      alive: () => false,
      terminate: async () => "terminated",
      ...extra,
      launch: async (input) => { counters.launches += 1; return extra.launch ? extra.launch(input) : fakeIdentity(input); },
    },
  };
}

function zreArtifactCount() {
  return cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = 'zre'").get().n;
}

test("lane predicates: a queued riemann task refuses a direct heavy job and names itself, while the worker reservation excludes its own id and never waits behind a queued follower", async () => {
  const a = await admitPack();
  const b = await admitPack();
  assert.match(busy.gpuBusy() ?? "", /Riemann Lab task owns the shared memory reservation/);
  const direct = busy.reserveDirectHeavyGpu(`direct:${randomUUID()}`, "probe");
  assert.equal(direct.admitted, false);
  assert.match(direct.reason, /Riemann Lab task/);
  const ctx = context();
  const claimed = jobs.claimNextGpuJob(ctx);
  assert.equal(claimed.id, a.run.jobId, "the new kind is claimable, oldest first");
  const fence = { workerName: ctx.workerName, owner: ctx.owner, generation: ctx.generation };
  const held = busy.reserveHeavyGpuForWorker(claimed.id, "Riemann pack", Date.now(), `worker:${claimed.id}:${ctx.owner}:${ctx.generation}`, fence);
  assert.equal(held.admitted, true, `queued follower ${b.run.jobId} must not block its leader: ${held.reason ?? ""}`);
  held.lease.release();
  // A second CLAIMED riemann task does block the worker form.
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'claimed', lease_owner = 'x', lease_expires_at = ? WHERE id = ?").run(new Date(Date.now() + 60_000).toISOString(), b.run.jobId);
  const blocked = busy.reserveHeavyGpuForWorker(claimed.id, "Riemann pack", Date.now(), `worker:${claimed.id}:${ctx.owner}:${ctx.generation}`, fence);
  assert.equal(blocked.admitted, false);
  assert.match(blocked.reason, /Riemann Lab task/);
  for (const id of [a.run.jobId, b.run.jobId]) cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed' WHERE id = ?").run(id);
  assert.equal(busy.gpuBusy(), null);
});

test("a pack runs end to end: write-ahead intent, one launch, the produced container decoded here, then published with its receipt", async () => {
  const { run, bytes } = await admitPack();
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId);
  const d = deps({ launch: async (input) => {
    // The intent is durable BEFORE the child exists.
    const live = jobs.getJob(job.id);
    assert.equal(live.result.riemannLaunch.launchToken, input.launchToken);
    assert.equal(store.getAttempt(run.attemptId).processState, "launch-intended");
    await provide(input.attemptDir);
    return fakeIdentity(input);
  } });
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  assert.equal(d.counters.launches, 1);
  assert.equal(jobs.getJob(job.id).status, "succeeded");
  const done = store.getRun(run.runId);
  assert.equal(done.state, "completed");
  const output = store.getArtifact(done.outputArtifactId);
  assert.equal(output.kind, "zre");
  const receipt = store.getReceipt(done.receiptId).receipt;
  assert.equal(receipt.evidence.bitExactRoundTrip, "passed");
  assert.equal(receipt.evidence.integrity, "passed");
  assert.equal(receipt.evidence.envelopeAuthentication, "not_applicable");
  assert.equal(receipt.measurements.ciphertextBytes, null, "an unmeasured value is null, never zero");
  assert.equal(receipt.measurements.inputBytes, String(bytes.length));
  const restored = [];
  const verification = await decodeZre([readFileSync(storage.resolveLocator(output.locator))], { sink: (b) => { restored.push(Buffer.from(b)); } });
  assert.deepEqual(Buffer.concat(restored), bytes);
  assert.equal(verification.originalSha256, sha(bytes));
  assert.equal(d.counters.released, 1);
});

test("publication refuses a container whose decoded digest differs from the source, and leaves nothing published", async () => {
  const { run, bytes } = await admitPack();
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  const before = zreArtifactCount();
  const wrong = Buffer.from(bytes); wrong[0] ^= 0xff;
  let producedPath = null;
  const d = deps({ launch: async (input) => { await provide(input.attemptDir, { substitute: wrong }); producedPath = path.join(input.attemptDir, "output.zre"); return fakeIdentity(input); } });
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  const failed = store.getRun(run.runId);
  assert.equal(failed.state, "failed");
  assert.equal(failed.reason.code, "INTEGRITY_FAILED");
  assert.equal(failed.outputArtifactId, null);
  assert.equal(zreArtifactCount(), before);
  assert.equal(store.getReceipt(failed.receiptId).receipt.evidence.bitExactRoundTrip, "failed");
  const produced = readFileSync(producedPath);
  assert.equal(existsSync(path.join(storage.riemannRoots().root, ...storage.artifactLocator(sha(produced)).split("/"))), false, "no content-addressed object");
  assert.equal(jobs.getJob(job.id).status, "failed");
});

test("a guardian refusal settles refused and launches nothing", async () => {
  const { run } = await admitPack();
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  const d = deps({ prepare: async () => { throw new RiemannResourceRefusal("RESOURCE_UNAVAILABLE", "fixture deficit", { deficitBytes: 1 }); } });
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  assert.equal(d.counters.launches, 0);
  const refused = store.getRun(run.runId);
  assert.equal(refused.state, "refused");
  assert.equal(refused.reason.code, "RESOURCE_UNAVAILABLE");
  assert.equal(store.getAttempt(run.attemptId).processState, "not-launched");
  assert.equal(jobs.getJob(job.id).status, "failed");
});

test("an expired lease with a live external child is reclaimed by the SAME job ahead of a queued follower, and the child is observed, never relaunched", async () => {
  const { run } = await admitPack();
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  let polls = 0;
  let attemptDir = null;
  const first = deps({
    launch: async (input) => { attemptDir = input.attemptDir; return fakeIdentity(input); },
    // The first worker dies (a deploy): its generation is superseded while the child still runs.
    alive: () => { polls += 1; if (polls === 2) jobs.bootWorkerGeneration(ctx.workerName); return true; },
  });
  await executor.runRiemannTaskJob(job, ctx, first.overrides);
  assert.equal(first.counters.launches, 1);
  assert.equal(first.counters.released, 0, "a detached worker keeps the shared lease while its child may run");
  assert.equal(store.getRun(run.runId).state, "running");
  const follower = await admitPack();
  // An OLDER queued job (FIFO would pick it first): only the live-external-child guard keeps the claim on the owner.
  cockpitDb().prepare("UPDATE cockpit_jobs SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(follower.run.jobId);
  expireLease(job.id);
  const successor = context();
  const reclaimed = jobs.claimNextGpuJob(successor);
  assert.equal(reclaimed.id, job.id, "the live external owner, not the queued follower");
  let observed = 0;
  const second = deps({
    launch: async () => { throw new Error("a written-ahead launch must never be relaunched"); },
    alive: () => { observed += 1; return observed < 3; },
  });
  await provide(attemptDir);
  await executor.runRiemannTaskJob(reclaimed, successor, second.overrides);
  assert.equal(second.counters.launches, 0);
  assert.equal(store.getRun(run.runId).state, "completed");
  assert.equal(jobs.getJob(job.id).status, "succeeded");
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed' WHERE id = ?").run(follower.run.jobId);
});

test("a superseded generation commits nothing at finalization; its successor reconciles the same output without relaunching", async () => {
  const { run } = await admitPack();
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  const before = zreArtifactCount();
  const first = deps({
    launch: async (input) => { await provide(input.attemptDir); return fakeIdentity(input); },
    alive: () => { jobs.bootWorkerGeneration(ctx.workerName); return false; },
  });
  await executor.runRiemannTaskJob(job, ctx, first.overrides);
  const stale = store.getRun(run.runId);
  assert.notEqual(stale.state, "completed");
  assert.equal(stale.receiptId, null);
  assert.equal(zreArtifactCount(), before, "the old generation published no artifact record");
  assert.notEqual(jobs.getJob(job.id).status, "succeeded");
  expireLease(job.id);
  const successor = context();
  const reclaimed = jobs.claimNextGpuJob(successor);
  assert.equal(reclaimed.id, job.id);
  const second = deps({ launch: async () => { throw new Error("no relaunch"); } });
  await executor.runRiemannTaskJob(reclaimed, successor, second.overrides);
  assert.equal(second.counters.launches, 0);
  assert.equal(store.getRun(run.runId).state, "completed");
  assert.equal(zreArtifactCount(), before + 1);
});

test("restart with a dead child and no complete output settles INTERRUPTED and launches nothing", async () => {
  const { run } = await admitPack();
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  // The worker is superseded in the middle of launching: the intent is durable, the child identity never recorded.
  const first = deps({ launch: async (input) => { jobs.bootWorkerGeneration(ctx.workerName); return fakeIdentity(input); } });
  await executor.runRiemannTaskJob(job, ctx, first.overrides);
  assert.equal(first.counters.launches, 1);
  assert.ok(jobs.getJob(job.id).result.riemannLaunch);
  assert.equal(store.getAttempt(run.attemptId).child, null);
  expireLease(job.id);
  const successor = context();
  const reclaimed = jobs.claimNextGpuJob(successor);
  const second = deps({ launch: async () => { throw new Error("no relaunch"); } });
  await executor.runRiemannTaskJob(reclaimed, successor, second.overrides);
  assert.equal(second.counters.launches, 0);
  const settled = store.getRun(run.runId);
  assert.equal(settled.state, "failed");
  assert.equal(settled.reason.code, "INTERRUPTED");
  assert.equal(jobs.getJob(job.id).status, "failed");
  // And with the identity recorded but the child dead without a result: the same outcome.
  const other = await admitPack();
  const ctx2 = context();
  const job2 = jobs.claimNextGpuJob(ctx2);
  const third = deps({ alive: () => false });
  await executor.runRiemannTaskJob(job2, ctx2, third.overrides);
  assert.equal(third.counters.launches, 1);
  assert.equal(store.getRun(other.run.runId).reason.code, "INTERRUPTED");
});

test("cancellation settles only after the child's termination is CONFIRMED; an unconfirmed kill keeps the lease and the run open", async () => {
  const { run } = await admitPack();
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  const first = deps({
    alive: () => { jobs.requestStopJob(job.id); return true; },
    terminate: async () => { first.counters.terminated.push(store.getRun(run.runId).state); return "unresolved"; },
  });
  await executor.runRiemannTaskJob(job, ctx, first.overrides);
  assert.deepEqual(first.counters.terminated, ["running"]);
  assert.equal(store.getRun(run.runId).state, "running", "not cancelled while the process may live");
  assert.equal(first.counters.released, 0, "the shared lease is retained");
  assert.equal(jobs.getJob(job.id).result.phase, "PROCESS_UNRESOLVED");
  assert.equal(store.getAttempt(run.attemptId).processState, "unresolved");
  expireLease(job.id);
  const successor = context();
  const reclaimed = jobs.claimNextGpuJob(successor);
  assert.equal(reclaimed.id, job.id);
  const order = [];
  const second = deps({
    alive: () => true,
    terminate: async () => { order.push(`terminate:${store.getRun(run.runId).state}`); return "terminated"; },
    launch: async () => { throw new Error("no relaunch"); },
  });
  await executor.runRiemannTaskJob(reclaimed, successor, second.overrides);
  const cancelled = store.getRun(run.runId);
  assert.deepEqual(order, ["terminate:running"]);
  assert.equal(cancelled.state, "cancelled");
  assert.equal(cancelled.reason.code, "CANCELLED");
  assert.equal(jobs.getJob(job.id).status, "stopped");
  assert.equal(store.getAttempt(run.attemptId).processState, "terminated");
});
