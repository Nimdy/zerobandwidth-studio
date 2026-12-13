// The real owned child: scripts/riemann/providers/zre-provider.mjs started by lib/riemann/process-server.ts with a
// fixed argv, in its own systemd user scope when a user manager answers (else the clearly labelled test-only rlimit
// fallback, reported as a diagnostic), confirmed by pid + start tick, terminated by process group with confirmation,
// and driven end to end by the executor for pack, verify and restore. No GPU; tiny inputs except the kill test.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { writeFile, readFile } from "node:fs/promises";
import path from "node:path";

const jobs = await import("@/lib/projects/gpu-job-store");
const jobServer = await import("@/lib/riemann/job-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const { decodeZre } = await import("@/lib/riemann/container/index");

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const BUDGET = { rssBytes: 512 * 1024 * 1024, threads: 4, timeoutSeconds: 120, maxOutputBytes: 256 * 1024 * 1024 };
let scope = "unknown";

before(async () => {
  if (await proc.riemannScopeAvailable()) scope = "systemd";
  else { process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit"; scope = "test-rlimit-fallback"; }
});

async function publishInput(bytes, purpose = "input") {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}

async function attempt(bytes, operation = "pack", output = "output.zre", codec = { codec: "zstd", level: 3, chunkRawBytes: "65536" }) {
  const artifact = await publishInput(bytes);
  const attemptId = randomUUID();
  const dir = await storage.createAttemptDirectory(attemptId);
  const launchToken = randomUUID();
  await writeFile(path.join(dir, "job.json"), JSON.stringify({
    schema: "riemann-provider-job/v1", attemptId, launchToken, operation,
    input: { path: storage.resolveLocator(store.getArtifact(artifact.artifactId).locator), sha256: artifact.sha256, byteLength: artifact.byteLength },
    codec, limits: { maxExpandedBytes: "4294967296" }, output,
  }), { flag: "wx" });
  return { attemptId, dir, launchToken };
}

async function waitGone(identity, ms = 60_000) {
  const deadline = Date.now() + ms;
  while (proc.riemannChildAlive(identity)) {
    if (Date.now() > deadline) throw new Error("provider did not exit");
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("the provider starts with a fixed argv in its own scope, confirms its pid, and writes only its declared output", async (t) => {
  t.diagnostic(`process owner: ${scope}`);
  const bytes = Buffer.from(`owned child ${randomUUID()} `.repeat(4000));
  const a = await attempt(bytes);
  const identity = await proc.launchRiemannProvider({ attemptId: a.attemptId, attemptDir: a.dir, launchToken: a.launchToken, budget: BUDGET });
  assert.equal(identity.scope, scope);
  assert.ok(identity.pid > 1);
  assert.equal(identity.launchToken, a.launchToken);
  assert.match(identity.scriptSha256, /^[0-9a-f]{64}$/);
  if (scope === "systemd") {
    assert.equal(identity.unit, `zb-riemann-${a.attemptId}`);
    assert.equal(identity.observedMemoryMax, String(BUDGET.rssBytes), "the scope's memory.max is the RSS budget, observed");
  }
  await waitGone(identity);
  const result = JSON.parse(await readFile(path.join(a.dir, "result.json"), "utf8"));
  assert.equal(result.status, "succeeded");
  assert.equal(result.launchToken, a.launchToken);
  const container = await readFile(path.join(a.dir, "output.zre"));
  assert.equal(result.output.byteLength, String(container.length));
  const restored = [];
  await decodeZre([container], { sink: (b) => { restored.push(Buffer.from(b)); } });
  assert.equal(sha(Buffer.concat(restored)), sha(bytes));
});

test("termination kills the provider's process group and is confirmed before it is reported", async (t) => {
  t.diagnostic(`process owner: ${scope}`);
  const bytes = randomBytes(48 * 1024 * 1024);
  const a = await attempt(bytes, "pack", "output.zre", { codec: "zstd", level: 9, chunkRawBytes: "1048576" });
  const identity = await proc.launchRiemannProvider({ attemptId: a.attemptId, attemptDir: a.dir, launchToken: a.launchToken, budget: BUDGET });
  assert.equal(proc.riemannChildAlive(identity), true);
  const outcome = await proc.terminateRiemannChild(identity, { graceMs: 200 });
  assert.equal(outcome, "terminated");
  assert.equal(proc.riemannChildAlive(identity), false);
  const result = JSON.parse(await readFile(path.join(a.dir, "result.json"), "utf8").catch(() => "null"));
  assert.notEqual(result?.status, "succeeded", "a terminated provider never reports success");
  assert.equal(await proc.terminateRiemannChild(identity), "gone");
});

test("a recycled or foreign pid is never mistaken for the provider", () => {
  assert.equal(proc.riemannChildAlive({ pid: process.pid, startTicks: null, bootId: null, attemptDir: "/nonexistent" }), false, "this test process is alive but is not the provider");
  assert.equal(proc.riemannChildAlive({ pid: 2_000_000_000, startTicks: "1", bootId: null, attemptDir: "/x" }), false);
});

test("the executor drives the real provider end to end: pack, then verify and restore of the produced container", async (t) => {
  t.diagnostic(`process owner: ${scope}`);
  const bytes = Buffer.from(`end to end ${randomUUID()} `.repeat(3000));
  const input = await publishInput(bytes);
  const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });
  const run = async (body) => {
    const { run: admitted } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", ...body }, `run-${randomUUID()}`, HOST);
    const workerName = "riemann-process-test";
    const ctx = { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 1_000 };
    const job = jobs.claimNextGpuJob(ctx);
    assert.equal(job.id, admitted.jobId);
    await executor.runRiemannTaskJob(job, ctx, { reserve, prepare: async () => prepared, pollMs: 50 });
    return store.getRun(admitted.runId);
  };
  const packed = await run({ operation: "pack", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, codec: { codecId: "zstd/v1", level: 3 } });
  assert.equal(packed.state, "completed", JSON.stringify(packed.reason));
  const zre = store.getArtifact(packed.outputArtifactId);
  const receipt = store.getReceipt(packed.receiptId).receipt;
  assert.equal(receipt.evidence.bitExactRoundTrip, "passed");
  assert.match(receipt.measurements.peakRssBytes ?? "", /^\d+$/);
  assert.ok(Number(receipt.measurements.peakRssBytes) < BUDGET.rssBytes);
  const verified = await run({ operation: "verify", input: { artifactId: zre.artifactId, expectedSha256: zre.sha256 } });
  assert.equal(verified.state, "completed", JSON.stringify(verified.reason));
  assert.equal(verified.outputArtifactId, null);
  assert.equal(store.getReceipt(verified.receiptId).receipt.verified.originalSha256, sha(bytes));
  const restored = await run({ operation: "restore", input: { artifactId: zre.artifactId, expectedSha256: zre.sha256 } });
  assert.equal(restored.state, "completed", JSON.stringify(restored.reason));
  const file = store.getArtifact(restored.outputArtifactId);
  assert.equal(file.kind, "restored-file");
  assert.equal(file.sha256, sha(bytes));
  assert.deepEqual(await readFile(storage.resolveLocator(file.locator)), bytes);
});
