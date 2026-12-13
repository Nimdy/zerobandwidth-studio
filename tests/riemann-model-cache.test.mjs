// P11-T04/T05: the explicit model-cache resource profile, the streaming reference verifier, and the lifecycle record
// that keeps an archived model copy from being taken for the live weights. Isolated database and storage
// (tests/setup.mjs); the GPU worker is never started (its wake is replaced).
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => undefined } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const store = await import("@/lib/riemann/store-server");
const limits = await import("@/lib/riemann/limits");
const jobServer = await import("@/lib/riemann/job-server");
const research = await import("@/lib/riemann/research-lanes-server");
const { prepareRiemannTask } = await import("@/lib/projects/model-residency");
const { encodeZreBytes } = await import("@/lib/riemann/container/index");
const modelCache = await import("@/lib/riemann/integrations/model-cache");
const uploadsRoute = await import("@/app/api/riemann/uploads/route");
const runsRoute = await import("@/app/api/riemann/runs/route");
const capabilitiesRoute = await import("@/app/api/riemann/capabilities/route");
const fixturesRoute = await import("@/app/api/riemann/fixtures/route");
const datasetsRoute = await import("@/app/api/riemann/datasets/route");
const revisionsRoute = await import("@/app/api/riemann/datasets/[id]/revisions/route");
const experimentsRoute = await import("@/app/api/riemann/experiments/route");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const MC = "model-cache-cpu/v1";
const GIB = BigInt(1024) ** BigInt(3);
const params = (id) => ({ params: Promise.resolve({ id }) });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function post(pathname, body, headers = {}) {
  return new Request(`${BASE}${pathname}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(promise) {
  const response = await promise;
  return { status: response.status, body: await response.json() };
}
const reserve = (declaredBytes, extra = {}) =>
  call(uploadsRoute.POST(post("/api/riemann/uploads", { apiVersion: V, declaredBytes, purpose: "input", ...extra }, { "idempotency-key": `mc-upload-${randomUUID()}` })));

/** A recorded opaque input of a stated size with no bytes behind it: pack admission reads only the record. */
function phantomInput(byteLength) {
  const digest = sha(Buffer.from(randomUUID()));
  return store.insertArtifact({ sha256: digest, byteLength, kind: "opaque-source", locator: `artifacts/${digest.slice(0, 2)}/${digest}` });
}
const packBody = (artifact, budget) => ({
  apiVersion: V, operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 },
  codec: { codecId: "zstd/v1", level: 3 }, ...(budget ? { budget: { profileId: budget } } : {}),
});

test("the model-cache profile keeps the baseline's memory and threads and is offered for codec runs only", () => {
  const p = limits.MODEL_CACHE_PROFILE;
  assert.equal(p.maxRssBytes, limits.BASELINE_PROFILE.maxRssBytes, "streaming: the RSS cap is not widened");
  assert.equal(p.threads, limits.BASELINE_PROFILE.threads);
  assert.ok(p.maxExpandedBytes > limits.BASELINE_PROFILE.maxExpandedBytes);
  assert.equal(limits.budgetProfile(MC, "run"), p);
  assert.equal(limits.budgetProfile(MC, "experiment"), null);
  assert.equal(limits.budgetProfile(MC, "research"), null);
  for (const lane of ["run", "experiment", "research"]) assert.equal(limits.budgetProfile("baseline-cpu/v1", lane), limits.BASELINE_PROFILE);
  // Scratch covers one inner container of the largest admitted original (pack) and one restored file (restore).
  const k = limits.expectedChunkCount(p.maxExpandedBytes, limits.FORMAT_CHUNK_TARGET_DEFAULT);
  assert.ok(limits.maxInnerBytes(limits.FORMAT_MANIFEST_MAX_BYTES, k, p.maxExpandedBytes) <= p.maxScratchBytes);
});

test("an upload above the baseline bound needs the profile named; an unknown or experiment-only name is refused", async () => {
  const over = String(BigInt(4) * GIB + BigInt(1));
  assert.equal((await reserve(over)).status, 413, "the baseline bound is unchanged without a profile");
  const named = await reserve(over, { profileId: MC });
  assert.equal(named.status, 201, JSON.stringify(named.body));
  assert.equal((await reserve(String(BigInt(48) * GIB + BigInt(1)), { profileId: MC })).status, 413, "the model-cache bound holds");
  const unknown = await reserve("10", { profileId: "nope/v1" });
  assert.equal(unknown.status, 422);
  assert.equal(unknown.body.error.code, "SPEC_INVALID");
  // The profile joins the reservation's digest: the same key with a different profile is a different request.
  const key = `mc-replay-${randomUUID()}`;
  const first = await call(uploadsRoute.POST(post("/api/riemann/uploads", { apiVersion: V, declaredBytes: "10", purpose: "input" }, { "idempotency-key": key })));
  assert.equal(first.status, 201);
  const other = await call(uploadsRoute.POST(post("/api/riemann/uploads", { apiVersion: V, declaredBytes: "10", purpose: "input", profileId: MC }, { "idempotency-key": key })));
  assert.equal(other.status, 409);
});

test("a model-sized pack is admitted only under the named profile, with its frozen budget", async () => {
  const big = phantomInput(BigInt(5) * GIB);
  const refused = await call(runsRoute.POST(post("/api/riemann/runs", packBody(big), { "idempotency-key": `mc-run-${randomUUID()}` })));
  assert.equal(refused.status, 413, JSON.stringify(refused.body));
  assert.equal(refused.body.error.code, "PAYLOAD_LIMIT");
  const admitted = await call(runsRoute.POST(post("/api/riemann/runs", packBody(big, MC), { "idempotency-key": `mc-run-${randomUUID()}` })));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  const spec = store.getSpec(store.getRun(admitted.body.run.runId).specId).spec;
  assert.equal(spec.budget.profileId, MC);
  assert.equal(spec.budget.maxRssBytes, String(limits.MODEL_CACHE_PROFILE.maxRssBytes));
  assert.equal(spec.budget.maxElapsedSeconds, 7200);
  assert.equal(spec.budget.maxExpandedBytes, String(BigInt(48) * GIB));
  const tooBig = phantomInput(BigInt(48) * GIB + BigInt(1));
  const over = await call(runsRoute.POST(post("/api/riemann/runs", packBody(tooBig, MC), { "idempotency-key": `mc-run-${randomUUID()}` })));
  assert.equal(over.status, 413);
});

test("the model-cache profile carries no envelope", () => {
  const artifactId = randomUUID();
  const body = {
    operation: "pack", input: { artifactId, expectedSha256: "a".repeat(64) }, codec: { codecId: "zstd/v1", level: 3 },
    envelope: { profileId: "age-x25519/v1", recipientIds: [randomUUID()] }, decryptionIdentityId: randomUUID(), budget: { profileId: MC },
  };
  assert.throws(() => jobServer.validateRunRequest(body), (e) => e.code === "SPEC_INVALID" && e.details.reason === "profile_no_envelope");
  assert.doesNotThrow(() => jobServer.validateRunRequest({ ...body, budget: { profileId: "baseline-cpu/v1" } }), "the baseline still admits an envelope");
});

test("experiment and research lanes refuse the model-cache profile", async () => {
  const fixture = await call(fixturesRoute.POST(post("/api/riemann/fixtures", { apiVersion: V, generatorId: "structured-text", seed: String(Date.now()), byteLength: "3000" }, { "idempotency-key": `mc-fx-${randomUUID()}` })));
  assert.equal(fixture.status, 201, JSON.stringify(fixture.body));
  const artifact = fixture.body.artifact;
  const dataset = await call(datasetsRoute.POST(post("/api/riemann/datasets", { apiVersion: V, label: "mc lanes", purpose: "benchmark" })));
  const datasetId = dataset.body.dataset.datasetId;
  const revision = await call(revisionsRoute.POST(post(`/api/riemann/datasets/${datasetId}/revisions`, {
    apiVersion: V, expectedParentRevisionId: null, splitRule: { seed: "s", heldOutFraction: 0, developmentFraction: 0 },
    entries: [{ artifactId: artifact.artifactId, expectedSha256: artifact.sha256, family: "text", sourceGroup: "g/1" }],
  }), params(datasetId)));
  assert.equal(revision.status, 201, JSON.stringify(revision.body));
  const experiment = (budget) => call(experimentsRoute.POST(post("/api/riemann/experiments", {
    apiVersion: V, hypothesisId: "H-CMP-1", datasetRevisionId: revision.body.revision.revisionId, arms: ["raw/v1", "zstd/v1@3"], repetitions: 1, seed: "7",
    purpose: "development", budget: { profileId: budget },
  })));
  const refused = await experiment(MC);
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body.error.details.reason, "budget");
  assert.equal((await experiment("baseline-cpu/v1")).status, 201, "the same request under the baseline is admitted");
  assert.throws(() => research.createProtocolExperiment({ apiVersion: V, hypothesisId: "H-ARITH-1", purpose: "development", seed: "mc-1", budget: { profileId: MC } }, null),
    (e) => e.code === "SPEC_INVALID" && e.details.reason === "budget");
});

test("guardian admission: the model-cache wall time is admitted only under its own profile, and its memory is not widened", async () => {
  const deps = { profileId: () => "dgx-spark", readHostMemory: () => ({ availableGb: 64 }), scratchAvailableBytes: () => 200 * 1024 ** 3 };
  const lim = { rssBytes: 512 * 1024 ** 2, scratchBytes: 45 * 1024 ** 3, threads: 4, timeoutSeconds: 7200 };
  const base = { jobId: "j", scratchRoot: "/tmp", assertLive: () => undefined, limits: lim };
  const ok = await prepareRiemannTask({ ...base, profileId: MC }, deps);
  assert.equal(ok.plannerReleased, false);
  assert.equal(ok.comfyTouched, false);
  await assert.rejects(prepareRiemannTask({ ...base, profileId: "baseline-cpu/v1" }, deps), /outside the closed profile budget/);
  await assert.rejects(prepareRiemannTask({ ...base, profileId: MC, limits: { ...lim, rssBytes: 1024 ** 3 } }, deps), /outside the closed profile budget/);
});

test("capabilities list both profiles with their lanes; the default limits stay the baseline", async () => {
  const body = await (await capabilitiesRoute.GET()).json();
  assert.equal(body.limits.maxUploadBytes, "4294967296");
  const byId = Object.fromEntries(body.budgets.map((b) => [b.profileId, b]));
  assert.deepEqual(byId[MC].lanes, ["run"]);
  assert.equal(byId[MC].envelope, false);
  assert.equal(byId[MC].maxUploadBytes, String(BigInt(48) * GIB));
  assert.deepEqual(byId["baseline-cpu/v1"].lanes, ["run", "experiment", "research"]);
});

// ---- the independent reference verifier, streamed through mmap ----------------------------------------------------
const REFERENCE = fileURLToPath(new URL("../scripts/riemann/reference/zre_reference.py", import.meta.url));
const py = (...args) => spawnSync("python3", ["-I", "-B", REFERENCE, ...args], { encoding: "utf8", timeout: 120_000 });

test("verify-stream and decode-stream agree with the TypeScript encoder; a refusal leaves no output and no part file", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zre-stream-"));
  try {
    const source = Buffer.concat([Buffer.alloc(3 * 1024 * 1024, 7), Buffer.from(randomUUID().repeat(9000))]);
    const { container } = await encodeZreBytes(source, { codec: "zstd", level: 3, chunkTarget: 1024 * 1024 });
    const file = path.join(dir, "a.zre");
    writeFileSync(file, container);
    const verified = py("verify-stream", file);
    assert.equal(verified.status, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).original_sha256, sha(source));
    const out = path.join(dir, "a.bin");
    const decoded = py("decode-stream", file, out);
    assert.equal(decoded.status, 0, decoded.stderr);
    assert.equal(sha(readFileSync(out)), sha(source));
    assert.equal(existsSync(`${out}.part`), false);
    assert.equal(py("decode-stream", file, out).status, 5, "an existing output is never overwritten");
    // A quota below the original refuses before anything is written.
    assert.equal(py("verify-stream", file, "1024").status, 4);
    // One flipped byte in the last chunk's payload: refused after earlier chunks were written; nothing remains.
    const bad = Buffer.from(container);
    bad[bad.length - 200] ^= 1;
    const badFile = path.join(dir, "bad.zre");
    writeFileSync(badFile, bad);
    const badOut = path.join(dir, "bad.bin");
    const refused = py("decode-stream", badFile, badOut);
    assert.equal(refused.status, 4, refused.stdout + refused.stderr);
    assert.equal(JSON.parse(refused.stdout).ok, false);
    assert.equal(existsSync(badOut), false);
    assert.equal(existsSync(`${badOut}.part`), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- P11-T05 lifecycle record -------------------------------------------------------------------------------------
const LIVE = "/home/u/work/ComfyUI/models";
const DISPOSABLE = "/home/u/.local/share/zerobandwidth/qualification/_disposable/p11-model-cache";
const SRC_SHA = "1".repeat(64);
function record(overrides = {}) {
  return {
    schema: "riemann-model-cache-record/v1", recordKind: "disposable-archived-model-copy", liveWeights: false,
    source: { path: `${LIVE}/vae/x.safetensors`, sha256: SRC_SHA, byteLength: "1000", format: "safetensors" },
    copy: { path: `${DISPOSABLE}/copies/x.safetensors`, sha256: SRC_SHA, readOnly: true, disposableRoot: DISPOSABLE },
    archive: { codecId: "zstd/v1", level: 3, chunkRawBytes: "4194304", byteLength: "800", sha256: "2".repeat(64), artifactId: null, runId: null },
    restore: { verified: true, restoredSha256: SRC_SHA, verifiers: ["riemann-executor", "zre_reference.py decode-stream"], verifiedAt: "2026-12-01T20:00:00Z" },
    createdAt: "2026-12-01T19:00:00Z", expiresAt: "2026-12-08T19:00:00Z",
    ...overrides,
  };
}
const ctx = { liveModelRoots: [LIVE] };
const reasonOf = (value) => { try { modelCache.validateModelCacheRecord(value, ctx); return null; } catch (e) { assert.ok(e instanceof modelCache.ModelCacheRecordError, String(e)); return e.reason; } };

test("a lifecycle record describes a verified disposable copy and can never be the live weights", () => {
  const ok = modelCache.validateModelCacheRecord(record(), ctx);
  assert.equal(modelCache.servableAsLiveWeights(ok), false);
  assert.equal(modelCache.modelCacheRecordState(ok, new Date("2026-12-02T00:00:00Z")), "current");
  assert.equal(modelCache.modelCacheRecordState(ok, new Date("2026-12-08T19:00:00Z")), "expired");
  assert.match(modelCache.modelCacheRecordSha256(ok), /^[0-9a-f]{64}$/);
  assert.equal(modelCache.modelCacheRecordSha256(record()), modelCache.modelCacheRecordSha256(JSON.parse(JSON.stringify(record()))));
  assert.equal(reasonOf(record({ liveWeights: true })), "live_weights");
  // A copy placed among the live weights, or a disposable root that contains or sits in them.
  assert.equal(reasonOf(record({ copy: { ...record().copy, path: `${LIVE}/vae/x-copy.safetensors`, disposableRoot: LIVE } })), "not_disposable");
  assert.equal(reasonOf(record({ copy: { ...record().copy, path: `${LIVE}/_disposable/c/x.safetensors`, disposableRoot: `${LIVE}/_disposable/c` } })), "inside_live_root");
  assert.throws(() => modelCache.validateModelCacheRecord(record(), { liveModelRoots: [`${LIVE}/../models`] }), (e) => e.reason === "path", "a live root is compared only in normalized form");
  assert.equal(reasonOf(record({ copy: { ...record().copy, path: `${DISPOSABLE}/../../models/x.safetensors` } })), "path");
  assert.equal(reasonOf(record({ copy: { ...record().copy, path: "/tmp/elsewhere/x.safetensors" } })), "outside_disposable");
  assert.equal(reasonOf(record({ copy: { ...record().copy, sha256: "3".repeat(64) } })), "copy_unverified");
  assert.equal(reasonOf(record({ copy: { ...record().copy, readOnly: false } })), "copy_writable");
  // A restore is verified only when its digest matches and someone checked it.
  assert.equal(reasonOf(record({ restore: { ...record().restore, restoredSha256: "4".repeat(64) } })), "restore_mismatch");
  assert.equal(reasonOf(record({ restore: { ...record().restore, verifiers: [] } })), "restore");
  assert.equal(reasonOf(record({ restore: { verified: false, restoredSha256: "4".repeat(64), verifiers: ["x"], verifiedAt: null } })), null, "a failed restore can be recorded as unverified");
  assert.equal(reasonOf(record({ expiresAt: "2026-12-20T19:00:01Z" })), "expiry");
  assert.equal(reasonOf(record({ archive: { ...record().archive, sha256: SRC_SHA } })), "archive_is_source");
  assert.equal(reasonOf({ ...record(), extra: 1 }), "shape");
  assert.throws(() => modelCache.validateModelCacheRecord(record(), { liveModelRoots: [] }), (e) => e.reason === "live_roots");
});

// ---- the experiment's instruments, end to end on a synthetic safetensors file (no model, no GPU) -------------------
const MEASURE = fileURLToPath(new URL("../scripts/riemann/model-cache/measure.py", import.meta.url));
const measure = (...args) => {
  const r = spawnSync("python3", ["-I", "-B", MEASURE, ...args], { encoding: "utf8", timeout: 120_000 });
  assert.equal(r.status, 0, `${args[0]}: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

test("measure.py: a verified read-only copy, a per-file eviction that mincore confirms, and a header-checked load", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "p11-measure-"));
  try {
    const header = Buffer.from(JSON.stringify({ w: { dtype: "BF16", shape: [1024, 1536], data_offsets: [0, 3 * 1024 * 1024] }, __metadata__: { k: "v" } }));
    const len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(header.length));
    const body = Buffer.alloc(3 * 1024 * 1024);
    for (let i = 0; i < body.length; i += 2) body[i] = i % 251;
    const src = path.join(dir, "m.safetensors");
    writeFileSync(src, Buffer.concat([len, header, body]));
    const dst = path.join(dir, "copy.safetensors");
    const copied = measure("copy", src, dst);
    assert.equal(copied.ok, true);
    assert.equal(copied.sha256, sha(readFileSync(src)));
    assert.equal(sha(readFileSync(dst)), copied.sha256, "the O_DIRECT tail is truncated back to the exact length");
    assert.throws(() => writeFileSync(dst, "x"), /EACCES|EPERM/, "the measured copy is read-only");
    const again = spawnSync("python3", ["-I", "-B", MEASURE, "copy", src, dst], { encoding: "utf8" });
    assert.notEqual(again.status, 0, "an existing copy is never overwritten");
    const evicted = measure("evict", dst);
    assert.ok(evicted.residency <= 0.01, `evicted residency ${evicted.residency}`);
    const cold = measure("load", dst, "stream", "cold");
    assert.equal(cold.header.format, "safetensors");
    assert.deepEqual(cold.header.dtypes, { BF16: 1 });
    assert.equal(cold.bytes, readFileSync(src).length);
    assert.equal(cold.coldAchieved, true);
    const warm = measure("load", dst, "stream", "warm");
    assert.ok(warm.residencyBefore > 0.99, `warm residency ${warm.residencyBefore}`);
    // A truncated file fails the header's coverage check rather than "loading".
    const cut = path.join(dir, "cut.safetensors");
    writeFileSync(cut, readFileSync(src).subarray(0, 1024 * 1024));
    assert.notEqual(spawnSync("python3", ["-I", "-B", MEASURE, "load", cut, "stream", "warm"], { encoding: "utf8" }).status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
