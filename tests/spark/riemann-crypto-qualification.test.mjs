/**
 * P16-T03/T04 — CRYPTOGRAPHIC INTEGRATION UNDER LIFECYCLE FAILURE (pinned age v1.3.2 on the Spark; synthetic
 * identities in the test sandbox's RIEMANN_IDENTITY_ROOT).
 *
 *  1. STAGING-ONLY DECRYPTION SURVIVES A DEAD WORKER (finding fixed in this change). The encrypted restore and the
 *     export's verification run IN the worker process. A worker PROCESS SIGKILLed mid-envelope never reaches the
 *     envelope module's own cleanup, so before the fix its decrypted inner container, verification copy and restored
 *     file — plaintext — stayed in the attempt directory after the successor settled the run (INTERRUPTED /
 *     KEY_UNAVAILABLE) and nothing ever removed them. Now the settled encrypted run removes exactly the envelope
 *     module's own staging names. Both directions are rehearsed with a real SIGKILL of a real worker process.
 *  2. THE PROVIDER PIN IS RE-VERIFIED AT ADMISSION. An encrypted admission against a provider root whose executable
 *     differs from the pin by one byte is PROVIDER_DRIFT and creates nothing; the faithful copy passes the provider
 *     check (the request then fails on its own merits); editing that copy in place after a successful admission is
 *     caught at the NEXT admission (the cached verification is keyed on dev/inode/size/mtime/ctime).
 */
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync, closeSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobServer = await import("@/lib/riemann/job-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const executor = await import("@/lib/riemann/execution-server");
const identities = await import("@/lib/riemann/crypto/identities-server");
const recipientsServer = await import("@/lib/riemann/recipients-server");
const { pinnedAgeExecutablePath, AGE_PROVIDER_PIN } = await import("@/lib/riemann/crypto/age-provider-server");
const { encodeZre } = await import("@/lib/riemann/container/index");

const sha = (b) => createHash("sha256").update(b).digest("hex");
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const SCRATCH = mkdtempSync(path.join(os.tmpdir(), "riemann-crypto-qual-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const A = await identities.createSyntheticIdentityForTests({ label: "qualification recovery A" });
const recipientA = (recipientsServer.registerRecipient({ label: "qualification A", recipient: A.recipient }, `recipient-${randomUUID()}`)).recipient;

async function publishInput(bytes) {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}
const context = (workerName = "riemann-crypto-qual") => ({ workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 60_000 });
async function provide(attemptDir) {
  const job = JSON.parse(await readFile(path.join(attemptDir, "job.json"), "utf8"));
  const source = await readFile(job.input.path);
  const parts = [];
  await encodeZre([source], { codec: job.codec.codec, level: job.codec.level ?? undefined, chunkTarget: Number(job.codec.chunkRawBytes), originalBytes: BigInt(source.length), originalSha256: job.input.sha256 }, (b) => { parts.push(Buffer.from(b)); });
  const out = Buffer.concat(parts);
  await writeFile(path.join(attemptDir, job.output), out, { flag: "wx" });
  await writeFile(path.join(attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: job.launchToken, operation: job.operation, output: { name: job.output, byteLength: String(out.length) }, summary: { kind: "pack" }, elapsedNanoseconds: "1000", peakRssBytes: "4096" }));
}
const fakeIdentity = (input) => ({ pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null });
const overrides = {
  reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
  prepare: async () => prepared, sleep: async () => {}, pollMs: 1, startGraceMs: 0, alive: () => false, terminate: async () => "terminated",
  launch: async (input) => { await provide(input.attemptDir); return fakeIdentity(input); },
};
const packBody = (artifact) => ({
  apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 },
  envelope: { profileId: "age-x25519/v1", recipientIds: [recipientA.recipientId] }, decryptionIdentityId: A.identityId,
});
const restoreBody = (artifact) => ({ apiVersion: "riemann-api/v1", operation: "restore", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, decryptionIdentityId: A.identityId });
const ENVELOPE_STAGING = /^(envelope-.*\.zre\.age|verify-.*\.zre|decrypted-.*\.zre\.partial|restored-.*\.bin)$/;
const envelopeLeftovers = (attemptId) => {
  const dir = storage.attemptDirectory(attemptId);
  return existsSync(dir) ? readdirSync(dir).filter((n) => ENVELOPE_STAGING.test(n)) : [];
};
const counts = () => ({
  runs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n,
  jobs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n,
  attempts: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_attempts").get().n,
});

/** A real encrypted export through the worker, in this process. */
async function encryptedArtifact(bytes) {
  const input = await publishInput(bytes);
  const { run } = await jobServer.admitRiemannRun(packBody(input), `pack-${randomUUID()}`, HOST);
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId);
  await executor.runRiemannTaskJob(job, ctx, overrides);
  const done = store.getRun(run.runId);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  return store.getArtifact(done.outputArtifactId);
}

/**
 * A worker PROCESS that admits one encrypted run (so it, and only it, holds the in-memory authorization), executes it,
 * and SIGKILLs itself the moment a watched envelope staging name appears in the attempt directory.
 */
const KILLED_WORKER = `
import { readdirSync } from "node:fs";
import { promises as fsp } from "node:fs";
import path from "node:path";
const jobs = await import("@/lib/projects/gpu-job-store");
const jobServer = await import("@/lib/riemann/job-server");
const storage = await import("@/lib/riemann/storage-server");
const executor = await import("@/lib/riemann/execution-server");
const { encodeZre } = await import("@/lib/riemann/container/index");
const [workerName, bodyJson, watchPattern] = process.argv.slice(2);
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const { run } = await jobServer.admitRiemannRun(JSON.parse(bodyJson), "killed-" + workerName, HOST);
process.stdout.write("ADMITTED " + run.runId + " " + run.attemptId + "\\n");
const ctx = { workerName, owner: "owner-" + workerName, generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60000, heartbeatMs: 60000 };
const job = jobs.claimNextGpuJob(ctx);
const dir = storage.attemptDirectory(run.attemptId);
const watch = new RegExp(watchPattern);
setInterval(() => {
  let names = [];
  try { names = readdirSync(dir); } catch {}
  const hit = names.find((n) => watch.test(n));
  if (hit) { process.stdout.write("KILLED AT " + hit + " WITH " + names.join(",") + "\\n"); process.kill(process.pid, "SIGKILL"); }
}, 1);
await executor.runRiemannTaskJob(job, ctx, {
  reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
  prepare: async () => (${JSON.stringify(prepared)}), sleep: async () => {}, pollMs: 1, startGraceMs: 0, alive: () => false, terminate: async () => "terminated",
  launch: async (input) => {
    const spec = JSON.parse(await fsp.readFile(path.join(input.attemptDir, "job.json"), "utf8"));
    const source = await fsp.readFile(spec.input.path);
    const parts = [];
    await encodeZre([source], { codec: spec.codec.codec, level: spec.codec.level ?? undefined, chunkTarget: Number(spec.codec.chunkRawBytes), originalBytes: BigInt(source.length), originalSha256: spec.input.sha256 }, (b) => { parts.push(Buffer.from(b)); });
    const out = Buffer.concat(parts);
    await fsp.writeFile(path.join(input.attemptDir, spec.output), out, { flag: "wx" });
    await fsp.writeFile(path.join(input.attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: spec.launchToken, operation: spec.operation, output: { name: spec.output, byteLength: String(out.length) }, summary: { kind: "pack" }, elapsedNanoseconds: "1000", peakRssBytes: "4096" }));
    return { pid: 2000000000, startTicks: "1", bootId: null, pgid: 2000000000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
  },
});
process.stdout.write("NOT KILLED\\n");
`;

async function runKilledWorker(body, watchPattern) {
  const script = path.join(SCRATCH, `killed-${randomUUID()}.mjs`);
  writeFileSync(script, KILLED_WORKER);
  const workerName = `riemann-crypto-killed-${randomUUID().slice(0, 8)}`;
  const child = spawn(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--conditions", "react-server", "--import", "./tests/setup.mjs", script, workerName, JSON.stringify(body), watchPattern], { cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (b) => { stdout += b; });
  child.stderr.on("data", (b) => { stderr += b; });
  const exit = await new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  assert.equal(exit.signal, "SIGKILL", `worker exit ${JSON.stringify(exit)}\n${stdout}\n${stderr}`);
  const [, runId, attemptId] = /ADMITTED (\S+) (\S+)/.exec(stdout) ?? [];
  assert.ok(runId, stdout);
  return { runId, attemptId, stdout };
}

async function successorSettles(runId) {
  const run = store.getRun(runId);
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(run.jobId);
  const ctx = context("riemann-crypto-successor");
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId, "the successor reclaims the dead worker's job");
  await executor.runRiemannTaskJob(job, ctx, { ...overrides, launch: async () => { throw new Error("no relaunch"); } });
  return store.getRun(runId);
}

test("a worker SIGKILLed mid-decryption of a .zre.age leaves no decrypted plaintext once the successor settles the run", async () => {
  const bytes = randomBytes(12 * 1024 * 1024);
  const artifact = await encryptedArtifact(bytes);
  const restoredBefore = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = 'restored-file'").get().n;
  const { runId, attemptId, stdout } = await runKilledWorker(restoreBody(artifact), "^restored-.*\\.bin$");
  // The hazard is real: the dead worker left the decrypted inner container and the restore in progress.
  const left = envelopeLeftovers(attemptId);
  assert.ok(left.some((n) => n.startsWith("decrypted-")) && left.some((n) => n.startsWith("restored-")), `${stdout}\n${left}`);
  const settled = await successorSettles(runId);
  assert.equal(settled.state, "failed");
  assert.equal(settled.reason.code, "INTERRUPTED");
  assert.deepEqual(envelopeLeftovers(attemptId), [], "no decrypted, verification or restored plaintext outlives the settled run");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = 'restored-file'").get().n, restoredBefore, "nothing published");
});

test("a worker SIGKILLed while verifying a fresh encrypted export leaves no verification plaintext or stray ciphertext", async () => {
  const input = await publishInput(randomBytes(6 * 1024 * 1024));
  const ageBefore = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = 'zre-age'").get().n;
  const { runId, attemptId, stdout } = await runKilledWorker(packBody(input), "^verify-.*\\.zre$");
  const left = envelopeLeftovers(attemptId);
  assert.ok(left.some((n) => n.startsWith("verify-")), `${stdout}\n${left}`);
  const settled = await successorSettles(runId);
  assert.equal(settled.state, "failed");
  assert.equal(settled.reason.code, "KEY_UNAVAILABLE", "the authorization died with its worker and is never renewed");
  assert.deepEqual(envelopeLeftovers(attemptId), []);
  assert.equal(existsSync(path.join(storage.attemptDirectory(attemptId), "output.zre")), false, "no compressed plaintext either");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = 'zre-age'").get().n, ageBefore, "nothing published");
});

test("admission re-verifies the age provider pin: drift refuses and creates nothing; an in-place edit after a pass is caught next time", async () => {
  const input = await publishInput(Buffer.from(`pin ${randomUUID()}`));
  const root = path.join(SCRATCH, "provider-copy");
  const dist = path.join(root, "age", "v1.3.2", "dist");
  mkdirSync(dist, { recursive: true, mode: 0o700 });
  for (const name of ["age", "age-keygen"]) copyFileSync(await pinnedAgeExecutablePath(name), path.join(dist, name));
  const previous = process.env.RIEMANN_PROVIDER_ROOT;
  process.env.RIEMANN_PROVIDER_ROOT = root;
  try {
    const admitWith = async (body) => {
      try { return { run: (await jobServer.admitRiemannRun(body, `pin-${randomUUID()}`, HOST)).run }; }
      catch (error) { return { code: error.code, reason: error.details?.reason }; }
    };
    // Faithful copy: the provider check passes; this admission is then complete (one run).
    const before = counts();
    const ok = await admitWith(packBody(input));
    assert.ok(ok.run, JSON.stringify(ok));
    // One byte changed IN PLACE (same inode, same size) after that successful verification.
    const exe = path.join(dist, "age");
    chmodSync(exe, 0o700); // the pinned copy is read-only; chmod changes ctime, the write changes mtime and ctime
    const fd = openSync(exe, "r+");
    try { writeSync(fd, Buffer.from([readFileSync(exe)[4096] ^ 0xff]), 0, 1, 4096); } finally { closeSync(fd); }
    const mid = counts();
    const drift = await admitWith(packBody(await publishInput(Buffer.from(`pin2 ${randomUUID()}`))));
    assert.deepEqual(drift, { code: "PROVIDER_DRIFT", reason: "executable_sha256" });
    assert.deepEqual(counts(), mid, "a drift refusal creates no run, job or attempt");
    assert.equal(mid.runs, before.runs + 1);
    assert.equal(AGE_PROVIDER_PIN.executables.age.size, readFileSync(exe).length, "the drift was same-size: only the hash can catch it");
  } finally {
    if (previous === undefined) delete process.env.RIEMANN_PROVIDER_ROOT; else process.env.RIEMANN_PROVIDER_ROOT = previous;
  }
});
