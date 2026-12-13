// Riemann storage and recovery controls (P15-T06). A cancelled or killed plain pack leaves its partial output.zre in
// its private attempt directory, and the receipt now SAYS so (`partialOutput: "retained"`, like every other child
// failure). The storage report lists it; the ONE explicit cleanup removes only a SETTLED run's retained partial output
// and staging names, lists each with its size and SHA-256, records that additively (never rewriting the receipt), and
// refuses while the run is not settled. Artifacts, inputs, bookkeeping files, a second link to a published object and
// anything outside the attempt directory are never removed. Store, ledger, storage and executor are real; the provider
// child is an in-process stub that writes a partial output and then dies or is cancelled.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { promises as fsp } from "node:fs";
import path from "node:path";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const jobServer = await import("@/lib/riemann/job-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const executor = await import("@/lib/riemann/execution-server");
const storageRoute = await import("@/app/api/riemann/storage/route");
const cleanupRoute = await import("@/app/api/riemann/runs/[id]/cleanup/route");
const receiptRoute = await import("@/app/api/riemann/receipts/[id]/route");
const eventsRoute = await import("@/app/api/riemann/runs/[id]/events/route");

const BASE = "http://127.0.0.1:3000";
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const exists = (file) => fsp.lstat(file).then(() => true, () => false);
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };

async function publish(bytes) {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}
async function admitPack() {
  const bytes = Buffer.from(`cleanup ${randomUUID()} `.repeat(400));
  const artifact = await publish(bytes);
  const { run } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 } }, `run-${randomUUID()}`, HOST);
  return { run, artifact, bytes };
}
function context() {
  const workerName = "riemann-cleanup-test";
  return { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 60_000 };
}
function fakeIdentity(input) {
  return { pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
}
/** Run the claimed pack with a stub child that writes `partial` as output.zre, then either dies or is cancelled. */
async function runWithPartial(run, partial, mode) {
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId, "the run's job is the next claim");
  let alive = true;
  await executor.runRiemannTaskJob(job, ctx, {
    reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
    prepare: async () => prepared,
    sleep: async () => {}, pollMs: 1, startGraceMs: 0,
    launch: async (input) => {
      await fsp.writeFile(path.join(input.attemptDir, "output.zre"), partial, { flag: "wx" });
      if (mode === "cancel") jobServer.cancelRiemannRun(run.runId, "operator cancel");
      else alive = false; // killed: no result.json, the child is simply gone
      return fakeIdentity(input);
    },
    alive: () => alive,
    terminate: async () => { alive = false; return "terminated"; },
  });
  return store.getRun(run.runId);
}
async function cleanup(runId) {
  const response = await cleanupRoute.POST(new Request(`${BASE}/api/riemann/runs/${runId}/cleanup`, { method: "POST", body: JSON.stringify({ apiVersion: "riemann-api/v1" }), headers: { "content-type": "application/json" } }), params(runId));
  return { status: response.status, body: await response.json() };
}
const cleanupRows = (runId) => cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_attempt_cleanups WHERE run_id = ?").get(runId).n;

test("a killed provider and a cancelled one both record their retained partial output on the receipt", async () => {
  const killed = await admitPack();
  const k = await runWithPartial(killed.run, Buffer.from("partial container, killed"), "kill");
  assert.equal(k.state, "failed");
  assert.equal(k.reason.code, "INTERRUPTED");
  assert.equal(k.reason.details.partialOutput, "retained");
  assert.equal(store.getReceipt(k.receiptId).receipt.reason.details.partialOutput, "retained", "the sealed receipt says what is left");
  assert.ok(await exists(path.join(storage.attemptDirectory(k.attemptId), "output.zre")), "retained, not removed automatically");

  const cancelled = await admitPack();
  const c = await runWithPartial(cancelled.run, Buffer.from("partial container, cancelled"), "cancel");
  assert.equal(c.state, "cancelled");
  assert.equal(c.reason.details.partialOutput, "retained");
  assert.equal(store.getReceipt(c.receiptId).receipt.reason.details.partialOutput, "retained");
  assert.ok(await exists(path.join(storage.attemptDirectory(c.attemptId), "output.zre")));
});

test("the storage report lists a settled run's retained partial by root-relative name and size, never a host path, and removes nothing", async () => {
  const { run } = await admitPack();
  const partial = Buffer.from(`report me ${randomUUID()}`);
  const settled = await runWithPartial(run, partial, "kill");
  const body = await (await storageRoute.GET()).json();
  const report = body.storage;
  assert.equal(report.schema, "riemann-storage-report/v1");
  const mine = report.retained.attempts.find((a) => a.runId === run.runId);
  assert.ok(mine, "the settled run's retained file is listed");
  assert.deepEqual(mine.files, [{ path: `attempts/${settled.attemptId}/output.zre`, kind: "partial-output", byteLength: String(partial.length) }]);
  assert.equal(mine.state, "failed");
  assert.equal(mine.reasonCode, "INTERRUPTED");
  assert.ok(report.artifacts.byKind.some((row) => row.kind === "opaque-source" && row.owner === "riemann" && row.records >= 1));
  assert.ok(!JSON.stringify(body).includes(storage.riemannRoots().root), "no host path leaves the server");
  assert.ok(await exists(path.join(storage.attemptDirectory(settled.attemptId), "output.zre")), "reading removes nothing");
});

test("cleanup refuses a run that is not settled and removes nothing", async () => {
  const { run } = await admitPack();
  const dir = storage.attemptDirectory(run.attemptId);
  await storage.createAttemptDirectory(run.attemptId);
  await fsp.writeFile(path.join(dir, "output.zre"), "not yet settled");
  const { status, body } = await cleanup(run.runId);
  assert.equal(status, 409);
  assert.equal(body.error.code, "RUN_ACTIVE");
  assert.equal(body.error.details.reason, "run_not_settled");
  assert.ok(await exists(path.join(dir, "output.zre")), "nothing removed while the worker may own the directory");
  assert.equal(cleanupRows(run.runId), 0);
  await fsp.rm(dir, { recursive: true, force: true });
  jobServer.cancelRiemannRun(run.runId, "test cleanup");
});

test("cleanup of a settled run removes exactly its partial and staging names, lists each with size and SHA-256, records it beside the unchanged receipt, and touches nothing else", async () => {
  const { run, artifact, bytes } = await admitPack();
  const partial = Buffer.from(`the partial ${randomUUID()} `.repeat(30));
  const settled = await runWithPartial(run, partial, "kill");
  const dir = storage.attemptDirectory(settled.attemptId);
  const staging = Buffer.from("stale staging bytes");
  const stagingName = `.publish.${randomUUID()}.part`;
  await fsp.writeFile(path.join(dir, stagingName), staging);
  // Not candidates: the run's bookkeeping, a Forensics snapshot copy's name, an unrelated file.
  for (const name of ["notes.txt", "forensic-source.tar"]) await fsp.writeFile(path.join(dir, name), name);
  // A second link to the published INPUT object, under a staging name: kept, never removed.
  const inputObject = storage.resolveLocator(store.getArtifact(artifact.artifactId).locator);
  const linkName = `.linked.${randomUUID()}.part`;
  await fsp.link(inputObject, path.join(dir, linkName));
  // A symlink named like a partial output, pointing at the published input: kept (not a regular file).
  await fsp.symlink(inputObject, path.join(dir, "restored.bin"));
  const before = await fsp.readdir(dir);
  const receiptBefore = store.getReceipt(settled.receiptId);

  const { status, body } = await cleanup(run.runId);
  assert.equal(status, 200, JSON.stringify(body));
  const result = body.cleanup;
  assert.deepEqual(result.removed, [
    { path: `attempts/${settled.attemptId}/${stagingName}`, kind: "staging", byteLength: String(staging.length), sha256: sha(staging) },
    { path: `attempts/${settled.attemptId}/output.zre`, kind: "partial-output", byteLength: String(partial.length), sha256: sha(partial) },
  ].sort((a, b) => (a.path < b.path ? -1 : 1)));
  assert.equal(result.removedBytes, String(partial.length + staging.length));
  assert.deepEqual(result.kept.map((k) => [k.path.split("/").pop(), k.reason]).sort(), [[linkName, "hard_linked"], ["restored.bin", "not_regular_file"]].sort());
  // Exactly those two names are gone.
  const after = await fsp.readdir(dir);
  assert.deepEqual(before.filter((n) => !after.includes(n)).sort(), ["output.zre", stagingName].sort());
  // The input object, its bytes and its single other name are intact; the artifact record is unchanged.
  assert.equal(sha(await fsp.readFile(inputObject)), sha(bytes));
  assert.equal(store.getArtifact(artifact.artifactId).sha256, artifact.sha256);
  // Recorded additively: a cleanup row, a run event, the receipt route lists it, and the receipt itself is unchanged.
  assert.equal(cleanupRows(run.runId), 1);
  assert.equal(result.record.cleanupId.length, 36);
  const receipt = await (await receiptRoute.GET(new Request(`${BASE}/x`), params(settled.receiptId))).json();
  assert.equal(receipt.receiptSha256, receiptBefore.sha256);
  assert.deepEqual(receipt.receipt, receiptBefore.receipt);
  assert.equal(receipt.cleanups.length, 1);
  assert.deepEqual(receipt.cleanups[0].removed, result.removed);
  const events = await (await eventsRoute.GET(new Request(`${BASE}/api/riemann/runs/${run.runId}/events?after=0`), params(run.runId))).json();
  assert.ok(events.events.some((e) => e.kind === "cleanup.removed" && e.message.includes(result.record.cleanupId)));

  // Idempotent: nothing is left to remove, and nothing more is recorded.
  const again = await cleanup(run.runId);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.cleanup.removed, []);
  assert.equal(again.body.cleanup.record, null);
  assert.equal(cleanupRows(run.runId), 1);
  for (const name of [linkName, "restored.bin"]) await fsp.rm(path.join(dir, name), { force: true });
});

test("cleanup refuses a malformed body and an unknown run", async () => {
  const bad = await cleanupRoute.POST(new Request(`${BASE}/x`, { method: "POST", body: JSON.stringify({ apiVersion: "riemann-api/v1", paths: ["artifacts"] }), headers: { "content-type": "application/json" } }), params(randomUUID()));
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, "UNKNOWN_FIELD");
  const missing = await cleanup(randomUUID());
  assert.equal(missing.status, 404);
});
