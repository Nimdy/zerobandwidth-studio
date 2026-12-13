// Riemann history and compatibility (P15-T04): a newer installation's container, profile file, report, receipt or
// frozen spec is refused (or, for stored records, named) with what was FOUND and what this version SUPPORTS — at the
// API, at the worker and in the Lab's readings — and never decoded, guessed or rewritten to look current. Old records
// are read from their own recorded values. Routes are called as Next calls them; the GPU worker is never started.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const store = await import("@/lib/riemann/store-server");
const jobServer = await import("@/lib/riemann/job-server");
const executor = await import("@/lib/riemann/execution-server");
const compat = await import("@/lib/riemann/compat");
const contracts = await import("@/lib/riemann/contracts");
const container = await import("@/lib/riemann/container/index");
const pcm = await import("@/lib/riemann/profiles/adaptive-pcm");
const { REPORT_SCHEMA: BENCH_REPORT_SCHEMA } = await import("@/lib/riemann/benchmarks/report");
const runsRoute = await import("@/app/api/riemann/runs/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const reportRoute = await import("@/app/api/riemann/runs/[id]/report/route");
const receiptRoute = await import("@/app/api/riemann/receipts/[id]/route");
const capabilitiesRoute = await import("@/app/api/riemann/capabilities/route");
const laneReport = await import("@/lib/riemann/ui/lane-report");
const vm = await import("@/lib/riemann/ui/view-model");

const BASE = "http://127.0.0.1:3000";
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const runCount = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n;

async function publish(bytes, purpose = "input") {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}
async function zreOf(source) {
  const parts = [];
  await container.encodeZre([source], { codec: "raw", chunkTarget: 65536, originalBytes: BigInt(source.length), originalSha256: sha(source) }, (b) => { parts.push(Buffer.from(b)); });
  return Buffer.concat(parts);
}
function runRequest(body) {
  return new Request(`${BASE}/api/riemann/runs`, { method: "POST", body: JSON.stringify({ apiVersion: "riemann-api/v1", ...body }), headers: { "content-type": "application/json", "idempotency-key": `compat-${randomUUID()}` } });
}
/** Leave the shared ledger idle: settle a queued run without launching anything. */
function drop(runId) { jobServer.cancelRiemannRun(runId, "test cleanup"); }

test("the supported lists restate their owners exactly: container version, profiles, receipt and run-spec schemas, every report schema in the source", () => {
  assert.deepEqual(compat.ZRE_SUPPORTED_VERSIONS, [`${container.ZRE_MAJOR}.${container.ZRE_MINOR}`]);
  assert.deepEqual(compat.PROFILE_SUPPORTED_IDS, [...pcm.PROFILE_IDS]);
  assert.deepEqual(compat.RECEIPT_SUPPORTED_SCHEMAS, [contracts.RIEMANN_RECEIPT_SCHEMA]);
  assert.deepEqual(compat.RUN_SPEC_SUPPORTED_SCHEMAS, [contracts.RIEMANN_RUN_SPEC_SCHEMA]);
  // Every report schema a server module or provider writes is one this version reads (a new one cannot be added in
  // one place only), and nothing is listed that nothing writes.
  const written = new Set();
  const scan = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "ui") scan(full); continue; }
      if (!/\.(ts|mjs)$/.test(entry.name) || entry.name === "compat.ts") continue;
      // riemann-storage-report/v1 is the storage route's own response, not a run report.
      for (const match of readFileSync(full, "utf8").matchAll(/"(riemann-[a-z0-9-]+-report\/v\d+)"/g)) if (match[1] !== "riemann-storage-report/v1") written.add(match[1]);
    }
  };
  scan(path.join(process.cwd(), "lib/riemann"));
  scan(path.join(process.cwd(), "scripts/riemann/providers"));
  assert.ok(written.has(BENCH_REPORT_SCHEMA));
  assert.deepEqual([...written].sort(), [...compat.REPORT_SUPPORTED_SCHEMAS].sort());
});

test("capabilities name every format this installation reads", async () => {
  const body = await (await capabilitiesRoute.GET()).json();
  assert.deepEqual(body.formats, compat.supportedFormats());
  assert.deepEqual(body.formats.containerVersions, ["1.0"]);
});

test("a newer ZRE container version is refused at admission with the version found and the versions supported; no run is created", async () => {
  const zre = await zreOf(Buffer.from(`compat ${randomUUID()} `.repeat(50)));
  for (const [major, minor] of [[2, 0], [1, 1]]) {
    const future = Buffer.from(zre);
    future.writeUInt16LE(major, 8);
    future.writeUInt16LE(minor, 10);
    const artifact = await publish(future, "archive");
    for (const operation of ["verify", "restore"]) {
      const before = runCount();
      const response = await runsRoute.POST(runRequest({ operation, input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 } }));
      const body = await response.json();
      assert.equal(response.status, 422, JSON.stringify(body));
      assert.equal(body.error.code, "FORMAT_UNSUPPORTED");
      assert.equal(body.error.details.reason, "version");
      assert.equal(body.error.details.found, `${major}.${minor}`);
      assert.equal(body.error.details.supported, "1.0");
      assert.match(body.error.message, new RegExp(`ZRE container version is ${major}\\.${minor}; this installation reads 1\\.0 only`));
      assert.equal(runCount(), before, "nothing admitted");
    }
  }
});

test("an uploaded profile file is refused by what it is: an unknown profile names the supported profiles; a known one names why it needs its export record", async () => {
  // Another research envelope: the profile magic, then a different identifier.
  const id = Buffer.from("research:adaptive.v2/pcm");
  const unknown = Buffer.concat([Buffer.from(pcm.PROFILE_MAGIC), Buffer.from([id.length & 0xff, id.length >> 8]), id, Buffer.alloc(256, 7)]);
  const a = await publish(unknown, "archive");
  const before = runCount();
  const refused = await (await runsRoute.POST(runRequest({ operation: "restore", input: { artifactId: a.artifactId, expectedSha256: a.sha256 } }))).json();
  assert.equal(refused.error.code, "FORMAT_UNSUPPORTED");
  assert.equal(refused.error.details.reason, "profile_unknown");
  assert.equal(refused.error.details.found, "research:adaptive.v2/pcm");
  assert.equal(refused.error.details.supported, "adaptive-pcm/v1");
  assert.match(refused.error.message, /export profile is research:adaptive\.v2\/pcm; this installation reads adaptive-pcm\/v1 only/);
  // A real adaptive-pcm/v1 prefix with no export record here: the profile carries no digest of its restored bytes.
  const known = Buffer.concat([Buffer.from(pcm.PROFILE_PREFIX), Buffer.alloc(256, 9)]);
  const b = await publish(known, "archive");
  const unrecorded = await (await runsRoute.POST(runRequest({ operation: "verify", input: { artifactId: b.artifactId, expectedSha256: b.sha256 } }))).json();
  assert.equal(unrecorded.error.code, "FORMAT_UNSUPPORTED");
  assert.equal(unrecorded.error.details.reason, "profile_unrecorded");
  assert.match(unrecorded.error.message, /no export record on this installation/);
  // Not a profile and not a ZRE: the ordinary refusal stands.
  const c = await publish(Buffer.from("plain bytes, no magic at all ".repeat(10)), "archive");
  const plain = await (await runsRoute.POST(runRequest({ operation: "verify", input: { artifactId: c.artifactId, expectedSha256: c.sha256 } }))).json();
  assert.equal(plain.error.details.reason, "magic");
  assert.equal(runCount(), before);
});

test("a stored report under a newer schema is named with the supported schemas (422), not called corrupt; the stored bytes are served by nothing", async () => {
  const input = await publish(Buffer.from(`report host ${randomUUID()}`));
  const { run } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, codec: { codecId: "raw/v1" } }, `run-${randomUUID()}`, HOST);
  try {
    const report = Buffer.from(JSON.stringify({ schema: "riemann-zeta-report/v2", runLabel: `run-${run.runId}`, summary: { zeros: 3 } }));
    const artifact = await publish(report);
    store.riemannWrite(() => {
      store.insertResearchRun({ runId: run.runId, kind: "computation", lane: "zeta-zeros", protocolExperimentId: null, purpose: "computation", config: { schema: "riemann-computation-config/v1", kind: "zeta-zeros" } });
      store.insertResearchReport({ runId: run.runId, artifactId: artifact.artifactId, reportSchema: "riemann-zeta-report/v2", recordsSha256: sha(""), recordCount: 0 });
    });
    const response = await reportRoute.GET(new Request(`${BASE}/x`), params(run.runId));
    const body = await response.json();
    assert.equal(response.status, 422, JSON.stringify(body));
    assert.equal(body.error.code, "FORMAT_UNSUPPORTED");
    assert.equal(body.error.details.reason, "report_schema_unsupported");
    assert.equal(body.error.details.found, "riemann-zeta-report/v2");
    assert.ok(body.error.details.supported.split(", ").includes("riemann-zeta-report/v1"));
    // The Lab's reading says the same, and never draws an unknown version with the generic reading.
    assert.equal(laneReport.parseLaneReport({ report: { schema: "riemann-zeta-report/v2", summary: { zeros: 3 } } }), null);
    assert.equal(laneReport.parseLaneReport({ report: { schema: "riemann-bench-report/v2", summary: {} } }), null);
    assert.match(laneReport.unsupportedReportSchema({ report: { schema: "riemann-bench-report/v2" } }), /report schema is riemann-bench-report\/v2; this installation reads .*riemann-bench-report\/v1/);
    assert.equal(laneReport.unsupportedReportSchema({ report: { schema: "riemann-zeta-report/v1" } }), null);
    assert.ok(laneReport.parseLaneReport({ report: { schema: "riemann-zeta-report/v1", summary: { zeros: 3 } } }), "a supported lane report still draws");
  } finally { drop(run.runId); }
});

test("a receipt sealed under a newer schema is served exactly as stored and named; the run view does not read its evidence as v1", async () => {
  const input = await publish(Buffer.from(`receipt host ${randomUUID()}`));
  const { run } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, codec: { codecId: "raw/v1" } }, `run-${randomUUID()}`, HOST);
  const sealed = { schema: "riemann-receipt/v2", runId: run.runId, outcome: "refused", evidence: { integrity: "passed", bitExactRoundTrip: "passed" }, newField: { x: 1 } };
  store.riemannWrite(() => {
    jobs.updateJob(run.jobId, { status: "failed", finishedAt: new Date().toISOString() });
    jobServer.settleRunRecords({ run: store.getRun(run.runId), state: "refused", reason: { code: "SPEC_INVALID", message: "m", retryable: false, retryAfterMs: null, stage: null, details: {} }, receipt: sealed });
  });
  const settled = store.getRun(run.runId);
  const receipt = await (await receiptRoute.GET(new Request(`${BASE}/x`), params(settled.receiptId))).json();
  assert.deepEqual(receipt.receipt, store.getReceipt(settled.receiptId).receipt, "the sealed receipt is served as stored, never rewritten");
  for (const [key, value] of Object.entries(sealed)) assert.deepEqual(receipt.receipt[key], value, `sealed field ${key} as written`);
  assert.equal(receipt.receiptSha256, store.getReceipt(settled.receiptId).sha256);
  assert.deepEqual(receipt.schemaSupport, { schema: "riemann-receipt/v2", supported: false, supportedSchemas: ["riemann-receipt/v1"] });
  const view = (await (await runRoute.GET(new Request(`${BASE}/x`), params(run.runId))).json()).run;
  assert.equal(view.evidence, undefined, "evidence of an unknown receipt schema is not lifted into the view");
  assert.deepEqual(view.receiptUnsupported, { schema: "riemann-receipt/v2", supportedSchemas: ["riemann-receipt/v1"] });
  const summary = vm.summarizeRun(vm.parseRunView({ run: view }));
  assert.match(summary.detail, /receipt schema riemann-receipt\/v2 is not read by this version \(it reads riemann-receipt\/v1\)/);
});

test("a queued run whose frozen spec a newer installation wrote is refused by the worker before anything is read or launched", async () => {
  const input = await publish(Buffer.from(`spec host ${randomUUID()}`));
  const { run: model } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, codec: { codecId: "raw/v1" } }, `run-${randomUUID()}`, HOST);
  const spec = { ...store.getSpec(store.getRun(model.runId).specId).spec, schema: "riemann-run-spec/v2" };
  drop(model.runId);
  const runId = randomUUID(); const attemptId = randomUUID(); const jobId = randomUUID();
  store.riemannWrite(() => {
    const record = store.ensureSpec(spec);
    jobs.createRiemannTaskJob({ id: jobId, runId, attemptId, specSha256: record.sha256, initialize: () => store.insertAdmittedRun({
      runId, jobId, attemptId, specId: record.id, operation: "pack", totalBytes: Number(input.byteLength), scope: "compat-test", idempotencyKey: `compat-${randomUUID()}`, requestSha256: sha(runId),
    }) });
  });
  const ctx = { workerName: "riemann-compat-test", owner: randomUUID(), generation: jobs.bootWorkerGeneration("riemann-compat-test"), leaseMs: 60_000, heartbeatMs: 60_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, jobId);
  let launches = 0; let prepared = 0;
  await executor.runRiemannTaskJob(job, ctx, {
    reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
    prepare: async () => { prepared += 1; throw new Error("never prepared"); },
    launch: async () => { launches += 1; throw new Error("never launched"); },
    sleep: async () => {}, pollMs: 1, startGraceMs: 0,
  });
  const settled = store.getRun(runId);
  assert.equal(settled.state, "refused", JSON.stringify(settled.reason));
  assert.equal(settled.reason.code, "FORMAT_UNSUPPORTED");
  assert.equal(settled.reason.details.reason, "run_spec_unsupported");
  assert.equal(settled.reason.details.found, "riemann-run-spec/v2");
  assert.equal(settled.reason.details.supported, "riemann-run-spec/v1");
  assert.equal(launches + prepared, 0, "nothing was prepared or launched");
  assert.equal(store.getAttempt(attemptId).processState, "not-launched");
  assert.equal(jobs.getJob(jobId).status, "failed");
});
