// Riemann results (GET /api/riemann/results): real runs through the worker — a frozen-protocol H-ARITH-1 run whose
// report states no verdict, an H-SPEC-1 development run whose report states one, a zeta-zero computation, a run refused
// at preflight and one that failed — listed newest first with their execution state kept apart from what the verified
// report says; a tampered report loses its verdict and headline although the run stays completed; keyset pagination
// with a cursor bound to this list. Isolated database and storage (tests/setup.mjs). No GPU.
import { test, before, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const jobs = await import("@/lib/projects/gpu-job-store");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const experiments = await import("@/lib/riemann/experiment-server");
const research = await import("@/lib/riemann/research-lanes-server");
const results = await import("@/lib/riemann/results-server");
const resultsRoute = await import("@/app/api/riemann/results/route");
const runsRoute = await import("@/app/api/riemann/runs/route");
const { RiemannResourceRefusal } = await import("@/lib/projects/model-residency");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const BUDGET = { profileId: "baseline-cpu/v1" };
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });

before(async () => {
  if (!(await proc.riemannScopeAvailable())) process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit";
});

async function list(query = "") {
  const response = await resultsRoute.GET(new Request(`${BASE}/api/riemann/results${query}`));
  const body = await response.json();
  assert.equal(body.apiVersion, V);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { status: response.status, body };
}

async function execute(run, prepare = async () => prepared) {
  const ctx = { workerName: "riemann-results-test", owner: randomUUID(), generation: jobs.bootWorkerGeneration("riemann-results-test"), leaseMs: 60_000, heartbeatMs: 1_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId, "the admitted run is the claimed job");
  await executor.runRiemannTaskJob(job, ctx, { reserve, prepare, pollMs: 50 });
  return store.getRun(run.runId);
}

async function protocolRun(hypothesisId, testBudget) {
  const e = research.createProtocolExperiment({ apiVersion: V, hypothesisId, purpose: "development", seed: `results-${hypothesisId}`, budget: BUDGET }, null, { testBudget }).experimentRevision;
  const { run } = await experiments.admitExperimentRun(e.experimentRevisionId, `results-${randomUUID()}`, HOST);
  return execute(run);
}

async function computation(count, prepare) {
  const { run } = await research.admitComputation({ apiVersion: V, kind: "zeta-zeros", count }, `results-${randomUUID()}`, HOST);
  return execute(run, prepare);
}

const runs = {};

test("results keep execution state apart from what the verified report says", async () => {
  runs.arith = await protocolRun("H-ARITH-1", { checkpoints: [50, 74, 100, 1000] });
  runs.spec = await protocolRun("H-SPEC-1", { families: ["sines-i16"], filesPerSplit: 1 });
  runs.zeta = await computation("5");
  runs.refused = await computation("6", async () => { throw new RiemannResourceRefusal("RESOURCE_UNAVAILABLE", "fixture deficit", { deficitBytes: 1 }); });
  runs.failed = await computation("7", async () => { throw new Error("fixture preparation failure"); });
  assert.equal(runs.arith.state, "completed", JSON.stringify(runs.arith.reason));
  assert.equal(runs.spec.state, "completed", JSON.stringify(runs.spec.reason));
  assert.equal(runs.zeta.state, "completed", JSON.stringify(runs.zeta.reason));
  assert.equal(runs.refused.state, "refused");
  assert.equal(runs.failed.state, "failed");

  const { status, body } = await list("?limit=100");
  assert.equal(status, 200, JSON.stringify(body).slice(0, 300));
  const byId = new Map(body.items.map((i) => [i.runId, i]));
  for (const item of body.items) {
    assert.ok(item.headline.length <= 4);
    assert.ok(item.headline.every((x) => typeof x.label === "string" && Number.isFinite(x.value) && typeof x.unit === "string"));
    assert.ok([null, "supported", "not_supported", "inconclusive", "not_applicable"].includes(item.hypothesisResult));
  }
  // Newest first.
  const created = body.items.map((i) => store.getRun(i.runId).createdAt);
  assert.deepEqual([...created].sort().reverse(), created);

  const arith = byId.get(runs.arith.id);
  assert.equal(arith.kind, "experiment");
  assert.equal(arith.hypothesisId, "H-ARITH-1");
  assert.equal(arith.purpose, "development");
  assert.equal(arith.executionState, "completed");
  assert.equal(arith.reportVerified, true);
  assert.equal(arith.hypothesisResult, null, "the H-ARITH-1 report states no verdict, so none is shown — completion is not support");
  assert.equal(arith.hypothesisResultBasis, null);
  assert.deepEqual(arith.headline.find((x) => x.label === "Checkpoints run"), { label: "Checkpoints run", value: 4, unit: "checkpoints" });
  assert.equal(arith.completedAt, runs.arith.updatedAt);

  const spec = byId.get(runs.spec.id);
  const specReport = (await experiments.verifiedRunReport(runs.spec.id)).report;
  assert.equal(spec.hypothesisResult, results.VERDICT_VOCABULARY[specReport.summary.hypothesisResult], "read from the report's own verdict field");
  assert.equal(spec.hypothesisResultBasis, "report.summary.hypothesisResult");
  assert.ok(spec.headline.length > 0);

  const zeta = byId.get(runs.zeta.id);
  assert.equal(zeta.kind, "computation");
  assert.equal(zeta.lane, "zeta-zeros");
  assert.equal(zeta.purpose, null);
  assert.equal(zeta.hypothesisResult, "not_applicable");
  assert.deepEqual(zeta.headline.find((x) => x.label === "Zeros computed"), { label: "Zeros computed", value: 5, unit: "zeros" });

  const refused = byId.get(runs.refused.id);
  assert.equal(refused.executionState, "refused");
  assert.equal(refused.reason.code, "RESOURCE_UNAVAILABLE");
  assert.equal(refused.reportVerified, null);
  assert.deepEqual(refused.headline, []);
  assert.equal(refused.completedAt, runs.refused.updatedAt);
  const failed = byId.get(runs.failed.id);
  assert.equal(failed.executionState, "failed");
  assert.ok(failed.reason && typeof failed.reason.code === "string");
  assert.deepEqual(failed.headline, []);
});

test("a report that no longer verifies loses its verdict and headline; the run is still completed", async () => {
  const before = (await list("?limit=100")).body.items.find((i) => i.runId === runs.spec.id);
  assert.notEqual(before.hypothesisResult, null);
  const artifact = store.getArtifact(store.getResearchReport(runs.spec.id).artifactId);
  const file = storage.resolveLocator(artifact.locator);
  const bytes = readFileSync(file);
  bytes[bytes.length - 2] ^= 1;
  chmodSync(file, 0o600);
  writeFileSync(file, bytes);
  const after = (await list("?limit=100")).body.items.find((i) => i.runId === runs.spec.id);
  assert.equal(after.executionState, "completed");
  assert.equal(after.reportVerified, false);
  assert.equal(after.hypothesisResult, null);
  assert.equal(after.hypothesisResultBasis, null);
  assert.deepEqual(after.headline, []);
});

test("keyset pagination: every run exactly once, newest first, with a cursor bound to this list", async () => {
  const all = (await list("?limit=100")).body.items.map((i) => i.runId);
  assert.ok(all.length >= 5);
  const seen = [];
  let cursor = null;
  for (let pages = 0; pages < 50; pages++) {
    const page = (await list(`?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)).body;
    assert.ok(page.items.length <= 2);
    seen.push(...page.items.map((i) => i.runId));
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  assert.deepEqual(seen, all);
  for (const query of ["?cursor=not-a-cursor", "?limit=0", "?limit=101"]) {
    const r = await list(query);
    assert.equal(r.status, 422, query);
    assert.equal(r.body.error.code, "SPEC_INVALID");
  }
  const runsCursor = (await (await runsRoute.GET(new Request(`${BASE}/api/riemann/runs?limit=1`))).json()).nextCursor;
  assert.equal(typeof runsCursor, "string");
  assert.equal((await list(`?cursor=${encodeURIComponent(runsCursor)}`)).status, 422, "a /runs cursor is not a results cursor");
});
