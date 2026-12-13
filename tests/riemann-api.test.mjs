// Riemann HTTP routes, called as Next calls them: envelopes, idempotent admission, early typed refusals that create
// nothing, the raw upload's origin/size checks before any byte is read, cancellation, and the artifact route that
// serves only published bytes. The GPU worker is never started: its wake is replaced (the admission still asks once).
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { existsSync } from "node:fs";

let wakes = 0;
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => { wakes += 1; } } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
function host(id) { process.env.COCKPIT_HARDWARE_PROFILE = id; profiles.resetRuntimePolicyCache(); }
host("dgx-spark");
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const { recentTraceReceipts } = await import("@/lib/trace/runtime");
const uploadsRoute = await import("@/app/api/riemann/uploads/route");
const uploadRoute = await import("@/app/api/riemann/uploads/[id]/route");
const bytesRoute = await import("@/app/api/riemann/uploads/[id]/bytes/route");
const runsRoute = await import("@/app/api/riemann/runs/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const eventsRoute = await import("@/app/api/riemann/runs/[id]/events/route");
const cancelRoute = await import("@/app/api/riemann/runs/[id]/cancel/route");
const receiptRoute = await import("@/app/api/riemann/receipts/[id]/route");
const artifactRoute = await import("@/app/api/riemann/artifacts/[id]/route");
const capabilitiesRoute = await import("@/app/api/riemann/capabilities/route");
const provenanceRoute = await import("@/app/api/riemann/provenance/route");

const BASE = "http://127.0.0.1:3000";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
function jsonRequest(pathname, body, headers = {}, method = "POST") {
  return new Request(`${BASE}${pathname}`, { method, body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
const counts = () => ({
  runs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n,
  jobs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n,
  attempts: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_attempts").get().n,
});
function assertEnvelope(response, body) {
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(body.apiVersion, "riemann-api/v1");
  assert.match(body.requestId, /^[0-9a-f-]{36}$/);
}

async function upload(bytes, purpose = "input") {
  const created = await uploadsRoute.POST(jsonRequest("/api/riemann/uploads", { apiVersion: "riemann-api/v1", declaredBytes: String(bytes.length), purpose, expectedSha256: sha(bytes) }, { "idempotency-key": `upload-${randomUUID()}` }));
  assert.equal(created.status, 201);
  const { upload: u } = await created.json();
  const put = await bytesRoute.PUT(new Request(`${BASE}/api/riemann/uploads/${u.uploadId}/bytes`, { method: "PUT", body: bytes, headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) } }), params(u.uploadId));
  assert.equal(put.status, 201, await put.clone().text());
  return { uploadId: u.uploadId, artifact: (await put.json()).artifact };
}

test("capabilities report real host facts and start nothing", async () => {
  const before = counts();
  const response = await capabilitiesRoute.GET();
  const body = await response.json();
  assertEnvelope(response, body);
  assert.equal(body.host.id, "dgx-spark");
  // The envelope is exactly what the pinned provider's own verification says on this host (available on the Spark).
  const age = await (await import("@/lib/riemann/crypto/age-provider-server")).ageCapabilities();
  assert.equal(body.envelope.available, age.available);
  assert.equal(body.envelope.reason, age.available ? null : age.reason.message);
  assert.equal(body.envelope.executableSha256, age.executableSha256);
  assert.deepEqual(Object.keys(body.identities).sort(), ["count", "hasRecoveryIdentity"]);
  const ops = Object.fromEntries(body.operations.map((o) => [o.operation, o]));
  assert.equal(ops.pack.available, true);
  assert.equal(ops.benchmark.available, true, "benchmarking is offered as runs of frozen experiment revisions");
  assert.equal(ops.benchmark.reason, null);
  assert.equal(body.fixtures.available, true);
  assert.ok(body.fixtures.generators > 0);
  const lanes = Object.fromEntries(body.experiments.lanes.map((l) => [l.hypothesisId, l]));
  assert.equal(lanes["H-CMP-1"].available, true);
  assert.equal(lanes["H-CMP-1"].kind, "dataset-arms");
  for (const id of ["H-ARITH-1", "H-PRIM-1", "H-SPEC-1"]) {
    assert.equal(lanes[id].available, true, id);
    assert.equal(lanes[id].reason, null, id);
    assert.equal(lanes[id].kind, "frozen-protocol", id);
    assert.deepEqual(Object.keys(lanes[id].protocol).sort(), ["developmentScope", "heldOutScope", "summary"], id);
    assert.match(lanes[id].protocol.summary, /protocol\/v1/, id);
  }
  assert.equal(lanes["H-CRYPTO-1"].available, false);
  assert.equal(lanes["H-CRYPTO-1"].reason, "Closed: no construction (P10 disposition, 2026-12-01)");
  assert.deepEqual(body.computations.zetaZeros, { available: true, reason: null, maxCount: 10000 });
  // The atlas computations (additive, 2026-12-01): each available with its limits (tests/riemann-atlas.test.mjs).
  assert.deepEqual(Object.keys(body.computations).sort(), ["hardyZ", "keySpaceCertificate", "keySpaceToy", "primeCounting", "zetaDomain", "zetaZeros"], "the H-ZK-4 key-space computations are additive (tests/riemann-key-space-computations.test.mjs)");
  for (const key of ["zetaDomain", "hardyZ", "primeCounting"]) assert.equal(body.computations[key].available, true, key);
  assert.equal(ops["proof-check"].available, false);
  assert.ok(ops["proof-check"].reason);
  assert.deepEqual(body.codecs.map((c) => c.codecId), ["raw/v1", "zstd/v1"]);
  assert.equal(body.limits.maxUploadBytes, "4294967296");
  assert.ok(body.proofReplay.blockers.length > 0);
  assert.match(body.lane.consequence, /planner is not started/);
  assert.deepEqual(counts(), before);
  const prov = await (await provenanceRoute.GET(new Request(`${BASE}/api/riemann/provenance?kind=theorems&limit=2`))).json();
  assert.equal(prov.items.length, 2);
  assert.ok(prov.nextCursor);
  const next = await (await provenanceRoute.GET(new Request(`${BASE}/api/riemann/provenance?kind=theorems&limit=2&cursor=${prov.nextCursor}`))).json();
  assert.notDeepEqual(next.items[0], prov.items[0]);
  const foreign = await provenanceRoute.GET(new Request(`${BASE}/api/riemann/provenance?kind=sources&cursor=${prov.nextCursor}`));
  assert.equal(foreign.status, 422);
});

test("an upload is reserved idempotently, streamed, published once, and never appended to", async () => {
  const bytes = Buffer.from(`upload ${randomUUID()}`);
  const key = `upload-key-${randomUUID()}`;
  const body = { apiVersion: "riemann-api/v1", declaredBytes: String(bytes.length), purpose: "input" };
  const first = await uploadsRoute.POST(jsonRequest("/api/riemann/uploads", body, { "idempotency-key": key }));
  const firstBody = await first.json();
  assertEnvelope(first, firstBody);
  const again = await (await uploadsRoute.POST(jsonRequest("/api/riemann/uploads", body, { "idempotency-key": key }))).json();
  assert.equal(again.upload.uploadId, firstBody.upload.uploadId);
  const conflict = await uploadsRoute.POST(jsonRequest("/api/riemann/uploads", { ...body, declaredBytes: "9" }, { "idempotency-key": key }));
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error.code, "IDEMPOTENCY_CONFLICT");
  const id = firstBody.upload.uploadId;
  const put = await bytesRoute.PUT(new Request(`${BASE}/x`, { method: "PUT", body: bytes, headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) } }), params(id));
  assert.equal(put.status, 201);
  const { artifact } = await put.json();
  assert.equal(artifact.sha256, sha(bytes));
  assert.equal(artifact.byteLength, String(bytes.length));
  const status = await (await uploadRoute.GET(new Request(`${BASE}/x`), params(id))).json();
  assert.equal(status.upload.state, "complete");
  assert.deepEqual(status.upload.artifact, artifact);
  const repeat = new Request(`${BASE}/x`, { method: "PUT", body: bytes, headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) } });
  const second = await bytesRoute.PUT(repeat, params(id));
  assert.equal(second.status, 409);
  assert.equal(repeat.bodyUsed, false, "a completed upload never reads another body");
  const download = await artifactRoute.GET(new Request(`${BASE}/x`), params(artifact.artifactId));
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  assert.match(download.headers.get("content-disposition"), /^attachment;/);
  const ranged = await artifactRoute.GET(new Request(`${BASE}/x`, { headers: { range: "bytes=1-3" } }), params(artifact.artifactId));
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get("content-range"), `bytes 1-3/${bytes.length}`);
  assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), bytes.subarray(1, 4));
  const bad = await artifactRoute.GET(new Request(`${BASE}/x`, { headers: { range: `bytes=${bytes.length + 5}-` } }), params(artifact.artifactId));
  assert.equal(bad.status, 416);
  assert.equal(bad.headers.get("content-range"), `bytes */${bytes.length}`);
});

test("an empty file is a valid input: a zero-byte upload publishes the empty object", async () => {
  const { artifact } = await upload(Buffer.alloc(0));
  assert.equal(artifact.byteLength, "0");
  assert.equal(artifact.sha256, sha(Buffer.alloc(0)));
});

test("the raw upload refuses a cross-site write, a wrong type and an oversized length BEFORE reading any byte", async (t) => {
  const created = await (await uploadsRoute.POST(jsonRequest("/api/riemann/uploads", { apiVersion: "riemann-api/v1", declaredBytes: "8", purpose: "input" }, { "idempotency-key": `upload-${randomUUID()}` }))).json();
  const id = created.upload.uploadId;
  const guarded = (headers) => {
    const request = new Request(`${BASE}/api/riemann/uploads/${id}/bytes`, { method: "PUT", body: Buffer.alloc(64), headers });
    for (const reader of ["formData", "json", "text", "arrayBuffer", "blob"]) t.mock.method(request, reader, async () => assert.fail("read before refusing"));
    return request;
  };
  const cross = guarded({ host: "127.0.0.1:3001", origin: "https://evil.invalid", "sec-fetch-site": "cross-site", "content-type": "application/octet-stream" });
  assert.equal((await bytesRoute.PUT(cross, params(id))).status, 403);
  assert.equal(cross.bodyUsed, false);
  const typed = guarded({ "content-type": "text/plain", "content-length": "64" });
  const typedResponse = await bytesRoute.PUT(typed, params(id));
  assert.equal(typedResponse.status, 415);
  assert.equal(typed.bodyUsed, false);
  const big = guarded({ "content-type": "application/octet-stream", "content-length": "64" });
  const bigResponse = await bytesRoute.PUT(big, params(id));
  assert.equal(bigResponse.status, 413);
  assert.equal((await bigResponse.json()).error.code, "BODY_LIMIT");
  assert.equal(big.bodyUsed, false);
  assert.equal(store.getUpload(id).state, "reserved", "a refused request does not consume the upload");
  // A body that streams past its declaration without a length is cut at the bound and leaves no artifact.
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(6)); c.enqueue(new Uint8Array(6)); c.close(); } });
  const streamed = await bytesRoute.PUT(new Request(`${BASE}/x`, { method: "PUT", body: stream, duplex: "half", headers: { "content-type": "application/octet-stream" } }), params(id));
  assert.equal(streamed.status, 413);
  const after = store.getUpload(id);
  assert.equal(after.state, "failed");
  assert.equal(after.artifactId, null);
  assert.equal(existsSync(storage.uploadStagingPath(id)), false, "the partial staging file is removed");
  // Purpose limits are checked at reservation.
  const huge = await uploadsRoute.POST(jsonRequest("/api/riemann/uploads", { apiVersion: "riemann-api/v1", declaredBytes: "4294967297", purpose: "input" }, { "idempotency-key": `upload-${randomUUID()}` }));
  assert.equal(huge.status, 413);
});

test("admission is idempotent: same key + same request is one run, job and attempt; another request under the key is 409; a new key for the active spec is RUN_ACTIVE", async () => {
  const { artifact } = await upload(Buffer.from(`admit ${randomUUID()}`.repeat(50)));
  const body = { apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "raw/v1", level: null } };
  const key = `run-key-${randomUUID()}`;
  const wakesBefore = wakes;
  const before = counts();
  const first = await runsRoute.POST(jsonRequest("/api/riemann/runs", body, { "idempotency-key": key }));
  assert.equal(first.status, 202);
  const { run } = await first.json();
  assert.equal(first.headers.get("location"), `/api/riemann/runs/${run.runId}`);
  assert.equal(run.state, "queued");
  assert.equal(run.schema, "riemann-run-view/v1");
  assert.equal(wakes, wakesBefore + 1);
  const replay = await runsRoute.POST(jsonRequest("/api/riemann/runs", body, { "idempotency-key": key }));
  assert.equal(replay.status, 202);
  assert.equal((await replay.json()).run.runId, run.runId);
  assert.equal(wakes, wakesBefore + 1, "a replay wakes nothing");
  const after = counts();
  assert.deepEqual(after, { runs: before.runs + 1, jobs: before.jobs + 1, attempts: before.attempts + 1 });
  const conflict = await runsRoute.POST(jsonRequest("/api/riemann/runs", { ...body, codec: { codecId: "zstd/v1", level: 3 } }, { "idempotency-key": key }));
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error.code, "IDEMPOTENCY_CONFLICT");
  const active = await runsRoute.POST(jsonRequest("/api/riemann/runs", body, { "idempotency-key": `run-key-${randomUUID()}` }));
  assert.equal(active.status, 409);
  assert.equal((await active.json()).error.code, "RUN_ACTIVE");
  assert.deepEqual(counts(), after);

  // The ledger payload, and so its trace, is exactly the id/hash set.
  const job = jobs.getJob(run.jobId);
  assert.deepEqual(Object.keys(job.payload).sort(), ["attemptId", "runId", "specSha256", "version"]);
  assert.equal(job.payload.specSha256, run.specSha256);
  const traces = recentTraceReceipts(50, { jobId: run.jobId });
  const created = traces.find((r) => r.kind === "job.created");
  assert.ok(created, "job.created traced");
  assert.deepEqual(Object.keys(created.meta.payload).sort(), ["attemptId", "runId", "specSha256", "version"]);
  const traceText = JSON.stringify(traces);
  for (const secretish of [key, storage.riemannRoots().root, artifact.artifactId]) assert.ok(!traceText.includes(secretish), "no key, path or input locator in the trace");

  // Reads.
  const view = await (await runRoute.GET(new Request(`${BASE}/x`), params(run.runId))).json();
  assert.equal(view.run.runId, run.runId);
  const list = await (await runsRoute.GET(new Request(`${BASE}/api/riemann/runs?limit=5`))).json();
  assert.ok(list.items.some((r) => r.runId === run.runId));
  const events = await (await eventsRoute.GET(new Request(`${BASE}/x?after=0`), params(run.runId))).json();
  assert.equal(events.events[0].kind, "admitted");
  assert.equal(events.terminal, false);

  /* Page sizes are refused above their documented maximum, never clamped (2026-12-02: runs, provenance, events and
     trials used to accept up to 999 and cap it silently). Lists: 1..100 like every other list route; a run's events
     and trials: 1..200, which the Lab itself reads. */
  const trialsRoute = await import("@/app/api/riemann/runs/[id]/trials/route");
  const status = async (response) => { const r = await response; return [r.status, (await r.json()).error?.code ?? null]; };
  assert.deepEqual(await status(runsRoute.GET(new Request(`${BASE}/api/riemann/runs?limit=100`))), [200, null]);
  assert.deepEqual(await status(runsRoute.GET(new Request(`${BASE}/api/riemann/runs?limit=101`))), [422, "SPEC_INVALID"]);
  assert.deepEqual(await status(runsRoute.GET(new Request(`${BASE}/api/riemann/runs?limit=999`))), [422, "SPEC_INVALID"]);
  assert.deepEqual(await status(provenanceRoute.GET(new Request(`${BASE}/api/riemann/provenance?kind=theorems&limit=100`))), [200, null]);
  assert.deepEqual(await status(provenanceRoute.GET(new Request(`${BASE}/api/riemann/provenance?kind=theorems&limit=101`))), [422, "SPEC_INVALID"]);
  assert.deepEqual(await status(eventsRoute.GET(new Request(`${BASE}/x?after=0&limit=200`), params(run.runId))), [200, null]);
  assert.deepEqual(await status(eventsRoute.GET(new Request(`${BASE}/x?after=0&limit=201`), params(run.runId))), [422, "SPEC_INVALID"]);
  // A pack run has no trials, so a valid limit reaches the lookup (404 NOT_FOUND) instead of being refused as a page size.
  assert.deepEqual(await status(trialsRoute.GET(new Request(`${BASE}/x?limit=200`), params(run.runId))), [404, "NOT_FOUND"]);
  assert.deepEqual(await status(trialsRoute.GET(new Request(`${BASE}/x?limit=201`), params(run.runId))), [422, "SPEC_INVALID"]);
  assert.deepEqual(await status(trialsRoute.GET(new Request(`${BASE}/x?limit=0`), params(run.runId))), [422, "SPEC_INVALID"]);

  // Cancel a queued run: it settles without launching, with a receipt; a second cancel keeps the outcome.
  const cancel = await cancelRoute.POST(jsonRequest("/x", { apiVersion: "riemann-api/v1", reason: "changed my mind" }), params(run.runId));
  assert.equal(cancel.status, 200);
  const cancelled = (await cancel.json()).run;
  assert.equal(cancelled.state, "cancelled");
  assert.equal(jobs.getJob(run.jobId).status, "stopped");
  const receipt = await (await receiptRoute.GET(new Request(`${BASE}/x`), params(cancelled.receiptId))).json();
  assert.equal(receipt.receipt.outcome, "cancelled");
  assert.equal(receipt.receipt.cancelledBeforeLaunch, true);
  assert.equal((await (await cancelRoute.POST(jsonRequest("/x", { apiVersion: "riemann-api/v1" }), params(run.runId))).json()).run.state, "cancelled");
  const finalEvents = await (await eventsRoute.GET(new Request(`${BASE}/x?after=0`), params(run.runId))).json();
  assert.equal(finalEvents.terminal, true);
  assert.ok(finalEvents.events.some((e) => e.kind === "cancel.requested" && e.message === "changed my mind"));
});

test("early refusals are typed, create nothing and leak no host path", async () => {
  const { artifact } = await upload(Buffer.from(`refuse ${randomUUID()}`));
  const base = { apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 } };
  const cases = [
    [{ ...base, envelope: { profileId: "age-x25519/v1", recipientIds: [] } }, 422, "RECIPIENT_INVALID", /at least one recipient/],
    [{ ...base, operation: "benchmark", codec: undefined }, 422, "SPEC_INVALID", /experiments\/\[id\]\/runs/],
    [{ ...base, operation: "proof-check", codec: undefined }, 503, "HOST_UNQUALIFIED", null],
    [{ ...base, providers: [] }, 400, "UNKNOWN_FIELD", null],
    [{ ...base, codec: { codecId: "lz4/v1" } }, 422, "CODEC_UNSUPPORTED", null],
    [{ ...base, codec: { codecId: "zstd/v1", level: 4 } }, 422, "SPEC_INVALID", null],
    [{ ...base, input: { ...base.input, expectedSha256: "f".repeat(64) } }, 409, "SOURCE_CHANGED", null],
    [{ ...base, input: { artifactId: randomUUID(), expectedSha256: artifact.sha256 } }, 404, "NOT_FOUND", null],
    [{ ...base, operation: "verify", codec: undefined }, 422, "FORMAT_UNSUPPORTED", null],
    [{ ...base, apiVersion: "riemann-api/v2" }, 422, "SPEC_INVALID", null],
  ];
  const before = counts();
  for (const [body, status, code, message] of cases) {
    const response = await runsRoute.POST(jsonRequest("/api/riemann/runs", body, { "idempotency-key": `refuse-${randomUUID()}` }));
    const text = await response.text();
    assert.equal(response.status, status, `${code}: ${text}`);
    const parsed = JSON.parse(text);
    assert.equal(parsed.error.code, code);
    if (message) assert.match(parsed.error.message, message);
    assert.ok(!text.includes(storage.riemannRoots().root), "no host path in an error");
    assert.equal(parsed.run, undefined);
  }
  const dup = await runsRoute.POST(jsonRequest("/api/riemann/runs", '{"apiVersion":"riemann-api/v1","operation":"pack","operation":"verify"}', { "idempotency-key": `refuse-${randomUUID()}` }));
  assert.equal(dup.status, 400);
  assert.equal((await dup.json()).error.code, "INVALID_JSON");
  const noKey = await runsRoute.POST(jsonRequest("/api/riemann/runs", base));
  assert.equal(noKey.status, 422);
  const tooBig = await runsRoute.POST(jsonRequest("/api/riemann/runs", { ...base, pad: "x".repeat(70_000) }, { "idempotency-key": `refuse-${randomUUID()}` }));
  assert.equal(tooBig.status, 413);
  host("rtx5090");
  try {
    const refused = await runsRoute.POST(jsonRequest("/api/riemann/runs", base, { "idempotency-key": `refuse-${randomUUID()}` }));
    assert.equal(refused.status, 503);
    assert.equal((await refused.json()).error.code, "HOST_UNQUALIFIED");
  } finally { host("dgx-spark"); }
  assert.deepEqual(counts(), before, "no run, job or attempt was fabricated");
});

test("the artifact route serves only published objects: a record that points at staging, or an unknown id, is never served", async () => {
  const { artifact } = await upload(Buffer.from(`publish ${randomUUID()}`));
  assert.equal((await artifactRoute.GET(new Request(`${BASE}/x`), params(randomUUID()))).status, 404);
  assert.equal((await artifactRoute.GET(new Request(`${BASE}/x`), params("not-a-uuid"))).status, 400);
  const staged = randomUUID();
  const rogue = randomUUID();
  cockpitDb().prepare("INSERT INTO riemann_artifacts (id, sha256, byte_length, kind, owner, locator, parents_json, created_at) VALUES (?, ?, 1, 'zre', 'riemann', ?, '[]', ?)")
    .run(rogue, "a".repeat(64), `inputs/${staged}.part`, new Date().toISOString());
  const response = await artifactRoute.GET(new Request(`${BASE}/x`), params(rogue));
  assert.equal(response.status, 404);
  // A published object whose bytes were altered on disk is refused, never served.
  const record = store.getArtifact(artifact.artifactId);
  const file = storage.resolveLocator(record.locator);
  const { chmodSync, writeFileSync, readFileSync } = await import("node:fs");
  const original = readFileSync(file);
  chmodSync(file, 0o600);
  writeFileSync(file, Buffer.concat([original, Buffer.from("x")]));
  assert.equal((await artifactRoute.GET(new Request(`${BASE}/x`), params(artifact.artifactId))).status, 409);
});
