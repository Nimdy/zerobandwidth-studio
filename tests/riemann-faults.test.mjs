// Riemann P02 fault matrix (P02-T03, T04, T07, T08) on disposable data: immutable input resolution, disk-full during
// staging and publication, a worker killed between publishing an object and adopting it, and queue truthfulness while
// a governed child runs. Store, ledger, storage, decoding and (where named) the real ZRE provider child are real;
// faults are injected by mutating the stored object, by stubbing node:fs promises for ENOSPC, by superseding a worker
// generation, and by SIGKILLing a separate worker process. Every case asserts the source bytes the system was given
// are unchanged by the system and that GET /api/riemann/runs/[id] carries the named reason.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { promises as fsp, constants } from "node:fs";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

// The queue snapshot asks ComfyUI for its queue; nothing listens here, so it reports unreachable (never empty-by-error).
process.env.COMFY_URL = "http://127.0.0.1:9";

const jobs = await import("@/lib/projects/gpu-job-store");
const busy = await import("@/lib/projects/gpu-busy");
const queueAdmin = await import("@/lib/projects/queue-admin");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobServer = await import("@/lib/riemann/job-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const { encodeZre } = await import("@/lib/riemann/container/index");

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const enospc = () => Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC", errno: -28 });
let scope = "unknown";
const scratchDirs = [];

before(async () => {
  if (await proc.riemannScopeAvailable()) scope = "systemd";
  else { process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit"; scope = "test-rlimit-fallback"; }
});
after(async () => { for (const dir of scratchDirs) await fsp.rm(dir, { recursive: true, force: true }); });

async function publishInput(bytes, purpose = "input") {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}

async function admit(body) {
  const { run } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", ...body }, `run-${randomUUID()}`, HOST);
  return run;
}

async function admitPack(bytes = Buffer.from(`riemann faults ${randomUUID()} `.repeat(200)), codec = { codecId: "zstd/v1", level: 3 }) {
  const artifact = await publishInput(bytes);
  const run = await admit({ operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec });
  return { run, bytes, artifact };
}

function context(workerName = "riemann-faults-test") {
  return { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 60_000 };
}
const fenceOf = (ctx) => ({ workerName: ctx.workerName, owner: ctx.owner, generation: ctx.generation });

function expireLease(jobId) {
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(jobId);
}

/** Claim the run's own job (each test leaves the ledger idle, so it is the next claim). */
function claim(run, ctx = context()) {
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId, "the run's job is the next claim");
  return { job, ctx };
}

/** The ZRE provider's pack, faithfully (the in-process stub riemann-worker.test.mjs uses). */
async function provide(attemptDir) {
  const job = JSON.parse(await fsp.readFile(path.join(attemptDir, "job.json"), "utf8"));
  const source = await fsp.readFile(job.input.path);
  const parts = [];
  await encodeZre([source], { codec: job.codec.codec, level: job.codec.level ?? undefined, chunkTarget: Number(job.codec.chunkRawBytes), originalBytes: BigInt(source.length), originalSha256: job.input.sha256 }, (b) => { parts.push(Buffer.from(b)); });
  const out = Buffer.concat(parts);
  await fsp.writeFile(path.join(attemptDir, job.output), out, { flag: "wx" });
  await fsp.writeFile(path.join(attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: job.launchToken, operation: job.operation, output: { name: job.output, byteLength: String(out.length) }, summary: { kind: "pack" }, elapsedNanoseconds: "1000", peakRssBytes: "4096" }));
  return out;
}

function fakeIdentity(input) {
  return { pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
}

function deps(extra = {}) {
  const counters = { launches: 0, released: 0 };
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

/** The real provider child, with real liveness and termination (the executor's defaults). */
function realDeps(beforeLaunch = async () => {}, afterLaunch = async () => {}) {
  const counters = { launches: 0 };
  return {
    counters,
    overrides: {
      reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
      prepare: async () => prepared,
      pollMs: 50,
      launch: async (input) => {
        counters.launches += 1;
        await beforeLaunch(input);
        const identity = await proc.launchRiemannProvider(input);
        await afterLaunch(input, identity);
        return identity;
      },
    },
  };
}

const objectPath = (artifactId) => storage.resolveLocator(store.getArtifact(artifactId).locator);
const addressOf = (digest) => path.join(storage.riemannRoots().root, ...storage.artifactLocator(digest).split("/"));
const exists = (file) => fsp.lstat(file).then(() => true, () => false);
const artifactRowsFor = (digest) => cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE sha256 = ?").get(digest).n;
const zreCount = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind IN ('zre', 'restored-file')").get().n;

async function viewOf(runId) {
  const response = await runRoute.GET(new Request(`http://127.0.0.1:3000/api/riemann/runs/${runId}`), { params: Promise.resolve({ id: runId }) });
  assert.equal(response.status, 200);
  return (await response.json()).run;
}

/** No success: failed run, failed receipt, no output, the job failed, and the reason retrievable over HTTP. */
async function assertFailed(run, code, why) {
  const settled = store.getRun(run.runId);
  assert.equal(settled.state, "failed", JSON.stringify(settled.reason));
  assert.equal(settled.reason.code, code, JSON.stringify(settled.reason));
  if (why !== undefined) assert.ok([why].flat().includes(settled.reason.details.reason), `reason ${settled.reason.details.reason} not in ${[why].flat()}`);
  assert.equal(settled.outputArtifactId, null);
  assert.equal(store.getReceipt(settled.receiptId).receipt.outcome, "failed");
  assert.equal(jobs.getJob(settled.jobId).status, "failed");
  const view = await viewOf(run.runId);
  assert.equal(view.state, "failed");
  assert.equal(view.reason.code, code);
  assert.equal(view.output, null);
  assert.equal(busy.gpuBusy(), null, "the ledger is idle again");
  return settled;
}

/** Make a 0400 stored object writable only for the duration of `fn` (the test is the mutator, never the system). */
async function asOwner(file, fn) {
  await fsp.chmod(file, 0o600);
  try { await fn(); } finally { await fsp.chmod(file, 0o400).catch(() => undefined); }
}

// ---------------------------------------------------------------------------------------------------------------
// P02-T03 — immutable input resolution

test("preflight refuses a missing, replaced, truncated, symlinked or hard-linked stored input with a named reason; nothing launches and no receipt succeeds", async () => {
  const cases = [
    { name: "missing", reason: "missing", mutate: async (file) => { await fsp.unlink(file); } },
    { name: "replaced with different bytes of equal length", reason: "digest_mismatch", mutate: async (file, bytes) => {
      const other = Buffer.from(bytes); other[other.length >> 1] ^= 0x5a;
      const swap = `${file}.swap`;
      await fsp.writeFile(swap, other, { mode: 0o400 });
      await fsp.rename(swap, file);
    } },
    { name: "truncated", reason: "size_mismatch", mutate: async (file, bytes) => { await asOwner(file, () => fsp.truncate(file, bytes.length - 7)); } },
    { name: "replaced by a symlink to an equal-content file", reason: "not_regular_file", mutate: async (file, bytes) => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "riemann-faults-twin-")); scratchDirs.push(dir);
      const twin = path.join(dir, "twin"); await fsp.writeFile(twin, bytes, { mode: 0o400 });
      await fsp.unlink(file); await fsp.symlink(twin, file);
    } },
    { name: "given an extra hard link (nlink 2)", reason: "hard_linked", mutate: async (file) => { await fsp.link(file, `${file}.alias`); } },
  ];
  for (const c of cases) {
    const { run, bytes, artifact } = await admitPack(Buffer.from(`input fault ${c.name} ${randomUUID()} `.repeat(300)));
    const file = objectPath(artifact.artifactId);
    assert.equal(sha(await fsp.readFile(file)), artifact.sha256);
    await c.mutate(file, bytes);
    const left = await storage.fileStamp(file);
    const leftBytes = left === null ? null : sha(await fsp.readFile(file));
    const zre = zreCount();
    const { job, ctx } = claim(run);
    const d = deps();
    await executor.runRiemannTaskJob(job, ctx, d.overrides);
    assert.equal(d.counters.launches, 0, `${c.name}: nothing launched`);
    const settled = await assertFailed(run, "SOURCE_CHANGED", c.reason);
    assert.equal(settled.stage, "preflight", c.name);
    assert.equal(store.getAttempt(run.attemptId).processState, "not-launched");
    assert.equal(zreCount(), zre, `${c.name}: nothing published`);
    // The system wrote nothing to the source: what the fixture left is still exactly there.
    assert.equal(await storage.fileStamp(file), left, `${c.name}: source untouched by the run`);
    if (leftBytes !== null) assert.equal(sha(await fsp.readFile(file)), leftBytes);
    await fsp.rm(`${file}.alias`, { force: true });
  }
});

test("hashVerifiedFile refuses an object touched, re-linked or replaced WHILE it is being read, each by name", async () => {
  const cases = [
    { name: "mtime changed mid-read", reason: "changed_while_read", act: async (file) => { await fsp.utimes(file, new Date(), new Date(Date.now() + 60_000)); } },
    { name: "hard link added mid-read", reason: "changed_while_read", act: async (file) => { await fsp.link(file, `${file}.alias`); } },
    { name: "inode replaced by equal bytes mid-read", reason: "changed_while_read", act: async (file) => {
      const swap = `${file}.swap`; await fsp.copyFile(file, swap); await fsp.chmod(swap, 0o400); await fsp.rename(swap, file);
    } },
  ];
  for (const c of cases) {
    const bytes = randomBytes(3 * 1024 * 1024);
    const artifact = await publishInput(bytes);
    const file = objectPath(artifact.artifactId);
    let fired = false;
    await assert.rejects(
      storage.hashVerifiedFile(file, { byteLength: BigInt(bytes.length), sha256: artifact.sha256 }, async () => { if (!fired) { fired = true; await c.act(file); } }),
      (error) => error.code === "SOURCE_CHANGED" && error.details.reason === c.reason,
      c.name,
    );
    assert.equal(sha(await fsp.readFile(file)), artifact.sha256, `${c.name}: the bytes themselves are unchanged`);
    await fsp.rm(`${file}.alias`, { force: true });
  }
});

test("a byte-identical object touched BEFORE preflight is the same source by content: it is re-hashed in full and the receipt is truthful (documented design)", async () => {
  const { run, bytes, artifact } = await admitPack();
  const file = objectPath(artifact.artifactId);
  await fsp.utimes(file, new Date(), new Date(Date.now() - 86_400_000));
  const { job, ctx } = claim(run);
  const d = deps({ launch: async (input) => { await provide(input.attemptDir); return fakeIdentity(input); } });
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  const done = store.getRun(run.runId);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  assert.equal(store.getReceipt(done.receiptId).receipt.evidence.bitExactRoundTrip, "passed");
  assert.equal(sha(await fsp.readFile(file)), sha(bytes));
});

test("a source rewritten after preflight, before the real provider reads it, fails SOURCE_CHANGED in the child; nothing is published", async (t) => {
  t.diagnostic(`process owner: ${scope}`);
  const { run, bytes, artifact } = await admitPack(Buffer.from(`rewritten ${randomUUID()} `.repeat(4000)));
  const file = objectPath(artifact.artifactId);
  let rewritten = null;
  const d = realDeps(async () => {
    // After the preflight hash and the write-ahead intent, before the child exists: same inode, same length.
    await asOwner(file, async () => {
      const handle = await fsp.open(file, constants.O_RDWR);
      try { await handle.write(Buffer.from([bytes[0] ^ 0xff]), 0, 1, 0); } finally { await handle.close(); }
    });
    rewritten = sha(await fsp.readFile(file));
  });
  const zre = zreCount();
  const { job, ctx } = claim(run);
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  assert.equal(d.counters.launches, 1);
  const settled = await assertFailed(run, "SOURCE_CHANGED", "source_digest");
  assert.ok(["retained", "none"].includes(settled.reason.details.partialOutput), "the partial container's disposition is recorded");
  assert.equal(zreCount(), zre);
  assert.equal(sha(await fsp.readFile(file)), rewritten, "the run did not write the source");
});

test("a source replaced by an identical copy (new inode) WHILE the real provider streams it fails SOURCE_CHANGED at finalization, never a receipt", async (t) => {
  t.diagnostic(`process owner: ${scope}`);
  const bytes = randomBytes(24 * 1024 * 1024);
  const { run, artifact } = await admitPack(bytes, { codecId: "zstd/v1", level: 9 });
  const file = objectPath(artifact.artifactId);
  let midStream = false;
  const d = realDeps(async () => {}, async (input) => {
    // Wait for the child's first progress record (it has opened the input and is streaming), then swap the inode.
    const progress = path.join(input.attemptDir, "progress.json");
    for (let i = 0; i < 400 && !(await exists(progress)); i++) await new Promise((r) => setTimeout(r, 10));
    midStream = !(await exists(path.join(input.attemptDir, "result.json")));
    const swap = `${file}.swap`;
    await fsp.writeFile(swap, bytes, { mode: 0o400 });
    await fsp.rename(swap, file);
  });
  const zre = zreCount();
  const { job, ctx } = claim(run);
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  t.diagnostic(`replacement landed ${midStream ? "while the child was streaming" : "after the child finished"}`);
  await assertFailed(run, "SOURCE_CHANGED", "changed_after_preflight");
  assert.equal(zreCount(), zre, "no container was adopted");
  assert.equal(sha(await fsp.readFile(file)), artifact.sha256);
});

test("verify and restore of a container replaced after preflight by a DIFFERENT valid container of equal length fail SOURCE_CHANGED and publish nothing", async (t) => {
  t.diagnostic(`process owner: ${scope}`);
  for (const operation of ["verify", "restore"]) {
    const encode = async (source) => {
      const parts = [];
      await encodeZre([source], { codec: "raw", chunkTarget: 65536, originalBytes: BigInt(source.length), originalSha256: sha(source) }, (b) => { parts.push(Buffer.from(b)); });
      return Buffer.concat(parts);
    };
    const a = Buffer.from(`container a ${randomUUID()} `.repeat(500));
    const b = Buffer.from(a); b[7] ^= 0x01;
    const zreA = await encode(a);
    const zreB = await encode(b);
    assert.equal(zreA.length, zreB.length);
    const artifact = await publishInput(zreA, "archive");
    const run = await admit({ operation, input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 } });
    const file = objectPath(artifact.artifactId);
    const d = realDeps(async () => {
      const swap = `${file}.swap`;
      await fsp.writeFile(swap, zreB, { mode: 0o400 });
      await fsp.rename(swap, file);
    });
    const outputs = zreCount();
    const restoredRowsForB = artifactRowsFor(sha(b));
    const { job, ctx } = claim(run);
    await executor.runRiemannTaskJob(job, ctx, d.overrides);
    await assertFailed(run, "SOURCE_CHANGED", ["changed_after_preflight", "digest_mismatch"]);
    assert.equal(zreCount(), outputs, `${operation}: nothing published`);
    assert.equal(artifactRowsFor(sha(b)), restoredRowsForB, `${operation}: the substituted container's original was not published as this input's restore`);
    assert.equal(sha(await fsp.readFile(file)), sha(zreB), `${operation}: the run did not write the source`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// P02-T04 — disk full

test("a provider that hits ENOSPC settles DISK_FULL, its partial output is removed (recorded), nothing is adopted and the source is untouched", async () => {
  const { run, artifact } = await admitPack();
  const file = objectPath(artifact.artifactId);
  const stamp = await storage.fileStamp(file);
  let attemptDir = null;
  const d = deps({ launch: async (input) => {
    attemptDir = input.attemptDir;
    const job = JSON.parse(await fsp.readFile(path.join(input.attemptDir, "job.json"), "utf8"));
    // What zre-provider.mjs does on ENOSPC: the output handle is closed (bytes so far stay) and result.json says DISK_FULL.
    await fsp.writeFile(path.join(input.attemptDir, "output.zre"), randomBytes(4096), { flag: "wx", mode: 0o600 });
    await fsp.writeFile(path.join(input.attemptDir, "result.json"), JSON.stringify({ status: "failed", launchToken: job.launchToken, operation: "pack", code: "DISK_FULL", reason: null, peakRssBytes: "4096" }));
    return fakeIdentity(input);
  } });
  const zre = zreCount();
  const { job, ctx } = claim(run);
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  const settled = await assertFailed(run, "DISK_FULL");
  assert.equal(settled.reason.details.partialOutput, "removed");
  assert.equal(await exists(path.join(attemptDir, "output.zre")), false, "the attempt-owned partial is gone");
  assert.equal(await exists(path.join(attemptDir, "result.json")), true, "diagnostics are retained in the attempt directory");
  assert.equal(zreCount(), zre);
  assert.equal(await storage.fileStamp(file), stamp, "the source object is untouched");
  assert.equal(sha(await fsp.readFile(file)), artifact.sha256);
});

for (const step of ["link", "fsync"]) {
  test(`ENOSPC at the publication ${step} settles DISK_FULL: no object at the address, no record, partial removed, source untouched`, async (t) => {
    const { run, artifact } = await admitPack();
    const file = objectPath(artifact.artifactId);
    const stamp = await storage.fileStamp(file);
    const outFile = path.join(storage.attemptDirectory(run.attemptId), "output.zre");
    let produced = null;
    const realLink = fsp.link.bind(fsp);
    const realOpen = fsp.open.bind(fsp);
    if (step === "link") {
      t.mock.method(fsp, "link", async (from, to) => { if (String(to).startsWith(storage.riemannRoots().artifacts)) throw enospc(); return realLink(from, to); });
    } else {
      t.mock.method(fsp, "open", async (target, flags, mode) => {
        const handle = await realOpen(target, flags, mode);
        if (target !== outFile) return handle;
        return new Proxy(handle, { get(h, p) {
          if (p === "sync") return async () => { throw enospc(); };
          const v = Reflect.get(h, p, h);
          return typeof v === "function" ? v.bind(h) : v;
        } });
      });
    }
    const d = deps({ launch: async (input) => { produced = sha(await provide(input.attemptDir)); return fakeIdentity(input); } });
    const { job, ctx } = claim(run);
    await executor.runRiemannTaskJob(job, ctx, d.overrides);
    t.mock.restoreAll();
    const settled = await assertFailed(run, "DISK_FULL", "publish_no_space");
    assert.equal(settled.stage, "publishing");
    assert.equal(settled.reason.details.partialOutput, "removed");
    assert.equal(await exists(outFile), false);
    assert.equal(await exists(addressOf(produced)), false, "nothing at the content address");
    assert.equal(artifactRowsFor(produced), 0, "nothing adopted");
    assert.equal(await storage.fileStamp(file), stamp);
    assert.equal(sha(await fsp.readFile(file)), artifact.sha256);
  });
}

test("ENOSPC while an upload is staged fails the upload DISK_FULL, removes its part and records no artifact", async (t) => {
  const bytes = randomBytes(64 * 1024);
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  const staging = storage.uploadStagingPath(upload.id);
  const realOpen = fsp.open.bind(fsp);
  t.mock.method(fsp, "open", async (target, flags, mode) => {
    const handle = await realOpen(target, flags, mode);
    if (target !== staging) return handle;
    return new Proxy(handle, { get(h, p) {
      if (p === "write") return async () => { throw enospc(); };
      const v = Reflect.get(h, p, h);
      return typeof v === "function" ? v.bind(h) : v;
    } });
  });
  await assert.rejects(jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream()), (error) => error.code === "DISK_FULL" && error.details.reason === "upload_no_space");
  t.mock.restoreAll();
  const failed = store.getUpload(upload.id);
  assert.equal(failed.state, "failed");
  assert.equal(failed.errorCode, "DISK_FULL");
  assert.equal(failed.artifactId, null);
  assert.equal(await exists(staging), false);
  assert.equal(artifactRowsFor(sha(bytes)), 0);
});

// ---------------------------------------------------------------------------------------------------------------
// P02-T04/T08 — a worker that dies between publishing the object and adopting it

test("a worker superseded after its object is published but before adoption: the successor settles OUTPUT_ADOPTION_FAILED; the orphan is never success; a fresh run re-adopts it only after full verification", async (t) => {
  const { run, bytes, artifact } = await admitPack();
  const file = objectPath(artifact.artifactId);
  const stamp = await storage.fileStamp(file);
  const { job, ctx } = claim(run);
  let produced = null;
  const realLink = fsp.link.bind(fsp);
  t.mock.method(fsp, "link", async (from, to) => {
    await realLink(from, to);
    // The object is on disk under its content address: this worker's generation dies here (a deploy).
    if (String(to).startsWith(storage.riemannRoots().artifacts)) jobs.bootWorkerGeneration(ctx.workerName);
  });
  const first = deps({ launch: async (input) => { produced = sha(await provide(input.attemptDir)); return fakeIdentity(input); } });
  await executor.runRiemannTaskJob(job, ctx, first.overrides);
  t.mock.restoreAll();
  const stranded = store.getRun(run.runId);
  assert.equal(stranded.state, "finalizing");
  assert.equal(stranded.stage, "publishing");
  assert.equal(stranded.receiptId, null);
  assert.equal(await exists(addressOf(produced)), true, "the published object exists");
  assert.equal(artifactRowsFor(produced), 0, "but nothing adopted it");
  assert.equal(jobs.getJob(job.id).status, "running", "the ledger still names the job");
  assert.match(busy.gpuBusy() ?? "", /Riemann Lab task/, "and the lane is still reported busy");
  // Restart: the successor reconciles the same attempt.
  expireLease(job.id);
  const successor = context();
  const reclaimed = jobs.claimNextGpuJob(successor);
  assert.equal(reclaimed.id, job.id);
  const second = deps({ launch: async () => { throw new Error("no relaunch"); } });
  await executor.runRiemannTaskJob(reclaimed, successor, second.overrides);
  assert.equal(second.counters.launches, 0);
  const settled = await assertFailed(run, "OUTPUT_ADOPTION_FAILED", "finalize_interrupted");
  assert.equal(settled.reason.details.observed, "missing");
  assert.equal(await exists(addressOf(produced)), true, "the orphan stays, unadopted");
  assert.equal(artifactRowsFor(produced), 0, "file existence created no success");
  assert.equal(await storage.fileStamp(file), stamp);
  // A fresh run of the same bytes verifies in full and adopts the same object.
  const again = await admit({ operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 } });
  const c = claim(again);
  await executor.runRiemannTaskJob(c.job, c.ctx, deps({ launch: async (input) => { await provide(input.attemptDir); return fakeIdentity(input); } }).overrides);
  const done = store.getRun(again.runId);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  assert.equal(store.getArtifact(done.outputArtifactId).sha256, produced);
  assert.equal(store.getReceipt(done.receiptId).receipt.evidence.bitExactRoundTrip, "passed");
  assert.equal(sha(await fsp.readFile(file)), sha(bytes));
});

const KILL_WORKER = `
import { promises as fsp } from "node:fs";
import path from "node:path";
const jobs = await import("@/lib/projects/gpu-job-store");
const executor = await import("@/lib/riemann/execution-server");
const storage = await import("@/lib/riemann/storage-server");
const { encodeZre } = await import("@/lib/riemann/container/index");
const prepared = ${JSON.stringify(prepared)};
const [workerName, owner] = process.argv.slice(2);
const ctx = { workerName, owner, generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60000, heartbeatMs: 60000 };
const job = jobs.claimNextGpuJob(ctx);
process.stdout.write("CLAIMED " + job.id + "\\n");
const realLink = fsp.link.bind(fsp);
Object.defineProperty(fsp, "link", { configurable: true, writable: true, value: async (from, to) => {
  await realLink(from, to);
  if (String(to).startsWith(storage.riemannRoots().artifacts)) {
    process.stdout.write("LINKED " + to + "\\n");
    process.kill(process.pid, "SIGKILL");
    await new Promise(() => {});
  }
} });
await executor.runRiemannTaskJob(job, ctx, {
  reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
  prepare: async () => prepared, sleep: async () => {}, pollMs: 1, startGraceMs: 0, alive: () => false, terminate: async () => "terminated",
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

test("a worker PROCESS SIGKILLed between link() and unlink() of publication: restart settles OUTPUT_ADOPTION_FAILED, releases the attempt's extra link, and the address stays adoptable", async () => {
  const { run, bytes, artifact } = await admitPack();
  const file = objectPath(artifact.artifactId);
  const stamp = await storage.fileStamp(file);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "riemann-faults-kill-")); scratchDirs.push(dir);
  const script = path.join(dir, "kill-worker.mjs");
  await fsp.writeFile(script, KILL_WORKER);
  const workerName = "riemann-faults-killed";
  const child = spawn(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--conditions", "react-server", "--import", "./tests/setup.mjs", script, workerName, randomUUID()], { cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", (b) => { stdout += b; });
  child.stderr.on("data", (b) => { stderr += b; });
  const exit = await new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  assert.equal(exit.signal, "SIGKILL", `worker exit ${JSON.stringify(exit)}\n${stdout}\n${stderr}`);
  assert.match(stdout, new RegExp(`CLAIMED ${run.jobId}`));
  const target = /LINKED (\S+)/.exec(stdout)?.[1];
  assert.ok(target, stdout);
  const produced = path.basename(target);
  const outFile = path.join(storage.attemptDirectory(run.attemptId), "output.zre");
  assert.equal((await fsp.lstat(target)).nlink, 2, "killed between link and unlink: the object and the staged name are one inode");
  assert.equal(store.getRun(run.runId).state, "finalizing");
  assert.equal(artifactRowsFor(produced), 0, "nothing adopted");
  assert.equal(jobs.getJob(run.jobId).status, "running");
  assert.match(busy.gpuBusy() ?? "", /Riemann Lab task/);
  assert.ok((await queueAdmin.renderQueueSnapshot()).items.some((item) => item.jobId === run.jobId), "the queue lists the stranded job");
  // Restart.
  expireLease(run.jobId);
  const successor = context();
  const reclaimed = jobs.claimNextGpuJob(successor);
  assert.equal(reclaimed.id, run.jobId);
  const second = deps({ launch: async () => { throw new Error("no relaunch"); } });
  await executor.runRiemannTaskJob(reclaimed, successor, second.overrides);
  const settled = await assertFailed(run, "OUTPUT_ADOPTION_FAILED", "finalize_interrupted");
  assert.equal(settled.reason.details.observed, "hard_linked");
  assert.equal(settled.reason.details.partialOutput, "released");
  assert.equal(await exists(outFile), false);
  assert.equal((await fsp.lstat(target)).nlink, 1, "the orphan is a single-link object again");
  assert.equal(artifactRowsFor(produced), 0);
  assert.equal(await storage.fileStamp(file), stamp);
  // The address is not poisoned: a fresh identical run verifies in full and adopts it.
  const again = await admit({ operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 } });
  const c = claim(again);
  await executor.runRiemannTaskJob(c.job, c.ctx, deps({ launch: async (input) => { await provide(input.attemptDir); return fakeIdentity(input); } }).overrides);
  const done = store.getRun(again.runId);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  assert.equal(store.getArtifact(done.outputArtifactId).sha256, produced);
  assert.equal(sha(await fsp.readFile(file)), sha(bytes));
});

// ---------------------------------------------------------------------------------------------------------------
// P02-T07 — queue truthfulness and stale generations

test("while a governed child runs the lane is busy in every reader, through a superseded worker too; the stale generation's late writes are refused", async () => {
  const { run, artifact } = await admitPack();
  const stamp = await storage.fileStamp(objectPath(artifact.artifactId));
  const { job, ctx } = claim(run);
  const seen = [];
  const snapshot = async (label) => {
    const queue = await queueAdmin.renderQueueSnapshot();
    seen.push({
      label,
      gpuBusy: busy.gpuBusy(),
      active: jobs.activeGpuJob()?.id ?? null,
      listed: jobs.listActiveGpuJobs().some((j) => j.id === job.id),
      queued: queue.items.some((item) => item.jobId === job.id),
      comfyReachable: queue.comfyReachable,
    });
  };
  let sleeps = 0;
  let attemptDir = null;
  const first = deps({
    launch: async (input) => { attemptDir = input.attemptDir; return fakeIdentity(input); },
    alive: () => true,
    sleep: async () => {
      sleeps += 1;
      if (sleeps === 1) await snapshot("child running");
      if (sleeps === 2) jobs.bootWorkerGeneration(ctx.workerName); // the worker's generation is superseded mid-run
    },
  });
  await executor.runRiemannTaskJob(job, ctx, first.overrides);
  assert.equal(first.counters.released, 0, "a detached worker keeps the shared lease while its child may run");
  await snapshot("worker superseded, child still running");
  expireLease(job.id);
  await snapshot("lease expired, child still running");
  for (const s of seen) {
    assert.match(s.gpuBusy ?? "", /Riemann Lab task/, s.label);
    assert.equal(s.active, job.id, s.label);
    assert.equal(s.listed, true, s.label);
    assert.equal(s.queued, true, `${s.label}: the queue is never reported empty while the governed child runs`);
  }
  // The stale generation's late writes are refused at every write path.
  const stale = fenceOf(ctx);
  assert.equal(jobs.ownsActiveJobLease(job.id, stale), false);
  assert.ok(!jobs.updateJobStrict(job.id, { status: "succeeded", finishedAt: new Date().toISOString() }, stale));
  assert.ok(!jobs.mergeJobResultStrict(job.id, { phase: "settled", outcome: "completed" }, stale));
  assert.equal(jobs.heartbeatJob(job.id, ctx.workerName, ctx.owner, ctx.generation, 60_000), false);
  assert.equal(jobs.getJob(job.id).status, "running");
  assert.equal(store.getRun(run.runId).state, "running");
  // A queued follower cannot take the lane while the owner's child may run.
  const follower = await admitPack();
  const successor = context();
  const reclaimed = jobs.claimNextGpuJob(successor);
  assert.equal(reclaimed.id, job.id, "the live owner is reclaimed, not the follower");
  const second = deps({
    launch: async () => { throw new Error("no relaunch"); },
    alive: () => false,
  });
  await provide(attemptDir);
  await executor.runRiemannTaskJob(reclaimed, successor, second.overrides);
  assert.equal(store.getRun(run.runId).state, "completed");
  assert.equal((await viewOf(run.runId)).state, "completed");
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed' WHERE id = ?").run(follower.run.jobId);
  assert.equal(busy.gpuBusy(), null);
  assert.equal((await queueAdmin.renderQueueSnapshot()).items.some((item) => item.jobId === job.id), false, "settled: gone from the queue");
  assert.equal(await storage.fileStamp(objectPath(artifact.artifactId)), stamp);
});
