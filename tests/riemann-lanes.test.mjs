// The governed P08/P09 lanes: frozen-protocol experiments (H-ARITH-1, H-PRIM-1, H-SPEC-1) admitted with exactly
// {hypothesisId, purpose, seed, budget}, run by the shared worker with their real providers (arith-provider.mjs,
// spectral-provider.mjs) in their own scope (or the labelled test-only rlimit fallback), their reports verified before
// they are published and again before they are served; a qualification run's held-out access on the protocol's ledger
// and a repeat flagged; a self-consistent but over-claiming report refused; the zeta-zero computation through the
// worker feeding /api/riemann/atlas/computed; upload labels; RunView stageLabel/progressUnit. Grids are narrowed only
// through the internal test budget (never a route field). Isolated database and storage (tests/setup.mjs). No GPU.
import { test, before, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

let wakes = 0;
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => { wakes += 1; } } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const experiments = await import("@/lib/riemann/experiment-server");
const research = await import("@/lib/riemann/research-lanes-server");
const jobServer = await import("@/lib/riemann/job-server");
const { canonicalizeJcs } = await import("@/lib/riemann/jcs");
const { H_ARITH_1_PROTOCOL, developmentGrid } = await import("@/lib/riemann/research/arith/protocol");
const { H_PRIM_1_PROTOCOL } = await import("@/lib/riemann/research/primality/protocol");
const { H_SPEC_1_PROTOCOL } = await import("@/lib/riemann/research/spectral/protocol");
const { H_NQR_1_PROTOCOL, H_GAP_1_PROTOCOL, H_APR_1_PROTOCOL } = await import("@/lib/riemann/research/consequences/protocol");
const { ZETA_ZERO_ORDINATES } = await import("@/lib/riemann/sources/reference-data");
const experimentsRoute = await import("@/app/api/riemann/experiments/route");
const experimentRunsRoute = await import("@/app/api/riemann/experiments/[id]/runs/route");
const reportRoute = await import("@/app/api/riemann/runs/[id]/report/route");
const trialsRoute = await import("@/app/api/riemann/runs/[id]/trials/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const computationsRoute = await import("@/app/api/riemann/computations/route");
const atlasRoute = await import("@/app/api/riemann/atlas/computed/route");
const uploadsRoute = await import("@/app/api/riemann/uploads/route");
const bytesRoute = await import("@/app/api/riemann/uploads/[id]/bytes/route");
const artifactsRoute = await import("@/app/api/riemann/artifacts/route");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const BUDGET = { profileId: "baseline-cpu/v1" };
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });
const NODE_FLAGS = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
let scope = "unknown";

before(async () => {
  if (await proc.riemannScopeAvailable()) scope = "systemd";
  else { process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit"; scope = "test-rlimit-fallback"; }
});

function post(pathname, body, headers = {}) {
  return new Request(`${BASE}${pathname}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(promise) {
  const response = await promise;
  const body = await response.json();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(body.apiVersion, V);
  return { status: response.status, body };
}
const get = (route, id, query = "") => call(route.GET(new Request(`${BASE}/x${query}`), params(id)));
const rows = (table) => cockpitDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

function context() {
  const workerName = "riemann-lanes-worker-test";
  return { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 1_000 };
}

async function execute(run, overrides = {}) {
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId, "the admitted run is the claimed job");
  await executor.runRiemannTaskJob(job, ctx, { reserve, prepare: async () => prepared, pollMs: 50, ...overrides });
  return store.getRun(run.runId);
}

/** A frozen-protocol experiment through the internal path a test budget needs (the route can never carry one). */
function protocolExperiment(hypothesisId, purpose, testBudget, seed = "lanes-1") {
  return research.createProtocolExperiment({ apiVersion: V, hypothesisId, purpose, seed, budget: BUDGET }, null, { testBudget }).experimentRevision;
}

async function runToCompletion(experimentRevisionId) {
  const { run } = await experiments.admitExperimentRun(experimentRevisionId, `run-${randomUUID()}`, HOST);
  const done = await execute(run);
  return { run, done };
}

const TINY = {
  "H-ARITH-1": { checkpoints: [50, 74, 100, 1000, 9973] },
  "H-PRIM-1": { bands: [16], perClassPerBand: 2 },
  "H-SPEC-1": { families: ["sines-i16"], filesPerSplit: 1 },
  // P08 follow-ons: a narrowed scope (exhaustive top, samples per group).
  "H-NQR-1": { exhaustiveLimit: 2000, samplesPerGroup: 2 },
  "H-GAP-1": { exhaustiveLimit: 5000, samplesPerGroup: 50 },
  "H-APR-1": { exhaustiveLimit: 30, samplesPerGroup: 0 },
};
const PROTOCOLS = { "H-ARITH-1": H_ARITH_1_PROTOCOL, "H-PRIM-1": H_PRIM_1_PROTOCOL, "H-SPEC-1": H_SPEC_1_PROTOCOL, "H-NQR-1": H_NQR_1_PROTOCOL, "H-GAP-1": H_GAP_1_PROTOCOL, "H-APR-1": H_APR_1_PROTOCOL };
const REPORT_SCHEMAS = {
  "H-ARITH-1": "riemann-arith-report/v1", "H-PRIM-1": "riemann-arith-report/v1", "H-SPEC-1": "riemann-spectral-report/v1",
  "H-NQR-1": "riemann-conseq-report/v1", "H-GAP-1": "riemann-conseq-report/v1", "H-APR-1": "riemann-conseq-report/v1",
};
const FOLLOW_ONS = ["H-NQR-1", "H-GAP-1", "H-APR-1"];

// ---------------------------------------------------------------------------------------------------------------
// Admission

test("each frozen-protocol lane admits exactly {hypothesisId, purpose, seed, budget}, freezes the research module's protocol, and refuses any other field", async () => {
  for (const hypothesisId of ["H-ARITH-1", "H-PRIM-1", "H-SPEC-1", ...FOLLOW_ONS]) {
    const before = rows("riemann_protocol_experiments");
    const created = await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId, purpose: "development", seed: "admit-1", budget: BUDGET })));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const e = created.body.experimentRevision;
    assert.equal(e.kind, "frozen-protocol");
    assert.equal(e.hypothesisId, hypothesisId);
    assert.equal(e.purpose, "development");
    assert.deepEqual(e.splits, ["development"]);
    assert.equal(e.datasetRevisionId, null);
    assert.deepEqual(e.arms, []);
    assert.equal(e.testBudget, null, "a route-made experiment never carries a test budget");
    assert.deepEqual(e.config.protocol, JSON.parse(JSON.stringify(PROTOCOLS[hypothesisId])), "the configuration carries the research module's frozen protocol verbatim");
    assert.equal(e.config.protocolSha256, store.canonicalSha256(e.config.protocol));
    assert.equal(e.configSha256, store.canonicalSha256(e.config), "the configuration SHA-256 is its identity");
    assert.equal(rows("riemann_protocol_experiments"), before + 1);
    const again = await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId, purpose: "development", seed: "admit-1", budget: BUDGET })));
    assert.equal(again.body.experimentRevision.experimentRevisionId, e.experimentRevisionId, "the same frozen configuration is the same revision");
    const qual = (await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId, purpose: "qualification", seed: "admit-1", budget: BUDGET })))).body.experimentRevision;
    assert.deepEqual(qual.splits, hypothesisId === "H-SPEC-1" ? ["development", "held_out"] : ["held_out"]);
    assert.equal(qual.config.readsHeldOut, true);

    const extras = [
      { datasetRevisionId: randomUUID() }, { arms: ["raw/v1"] }, { repetitions: 1 },
      { testBudget: TINY[hypothesisId] }, { grid: [1] }, { budget: { ...BUDGET, maxRssBytes: "1" } },
    ];
    const mid = rows("riemann_protocol_experiments");
    for (const extra of extras) {
      const r = await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId, purpose: "development", seed: "admit-2", budget: BUDGET, ...extra })));
      assert.equal(r.status, 400, `${hypothesisId} ${JSON.stringify(extra)}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error.code, "UNKNOWN_FIELD");
    }
    for (const [overrides, reason] of [[{ purpose: "tuning" }, "purpose"], [{ seed: "x".repeat(129) }, "seed"], [{ seed: "bad seed" }, "seed"], [{ budget: { profileId: "none/v1" } }, "budget"]]) {
      const r = await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId, purpose: "development", seed: "admit-3", budget: BUDGET, ...overrides })));
      assert.equal(r.status, 422, JSON.stringify(overrides));
      assert.equal(r.body.error.details.reason, reason);
    }
    assert.equal(rows("riemann_protocol_experiments"), mid, "a refused request creates nothing");
  }
  const list = await call(experimentsRoute.GET(new Request(`${BASE}/api/riemann/experiments?limit=100`)));
  assert.ok(list.body.items.some((e) => e.kind === "frozen-protocol" && e.hypothesisId === "H-SPEC-1"), "the experiment list carries frozen-protocol revisions with their kind");
});

test("the test budget exists only inside the test runner and only through the internal option", () => {
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.throws(() => protocolExperiment("H-PRIM-1", "development", TINY["H-PRIM-1"], "outside"), (e) => e.code === "SPEC_INVALID" && e.details.reason === "test_budget");
  } finally { process.env.NODE_TEST_CONTEXT = saved; }
  assert.throws(() => protocolExperiment("H-PRIM-1", "development", { bands: [40], perClassPerBand: 1 }), (e) => e.details.reason === "test_budget", "a development test budget cannot name a held-out band");
  assert.throws(() => protocolExperiment("H-ARITH-1", "development", { checkpoints: [20_000_000] }), (e) => e.details.reason === "test_budget", "nor a held-out point");
  const narrowed = protocolExperiment("H-PRIM-1", "development", TINY["H-PRIM-1"], "inside");
  assert.deepEqual(narrowed.testBudget, TINY["H-PRIM-1"]);
  assert.deepEqual(narrowed.config.lane.bands, [16]);
});

test("a frozen-protocol run admitted by the route: operation benchmark, its hypothesis, trials as the unit, a stage label until it is terminal", async () => {
  const e = (await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId: "H-ARITH-1", purpose: "development", seed: "route-run", budget: BUDGET })))).body.experimentRevision;
  const admitted = await call(experimentRunsRoute.POST(post(`/api/riemann/experiments/${e.experimentRevisionId}/runs`, { apiVersion: V }, { "idempotency-key": `run-${randomUUID()}` }), params(e.experimentRevisionId)));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  const run = admitted.body.run;
  assert.equal(run.operation, "benchmark");
  assert.equal(run.hypothesisId, "H-ARITH-1");
  assert.equal(run.computation, null);
  assert.equal(run.experimentRevisionId, e.experimentRevisionId);
  assert.equal(run.datasetRevisionId, null);
  assert.equal(run.progressUnit, "trials");
  assert.equal(run.totalBytes, String(developmentGrid().length), "the frozen development grid's checkpoint count");
  assert.equal(typeof run.stageLabel, "string");
  assert.ok(run.stageLabel.length > 0);
  const research = store.getResearchRun(run.runId);
  assert.equal(research.kind, "protocol-experiment");
  assert.equal(research.protocolExperimentId, e.experimentRevisionId);
  const busy = await call(experimentRunsRoute.POST(post(`/api/riemann/experiments/${e.experimentRevisionId}/runs`, { apiVersion: V }, { "idempotency-key": `run-${randomUUID()}` }), params(e.experimentRevisionId)));
  assert.equal(busy.body.error.code, "RUN_ACTIVE");
  // Settle it before launch so the worker tests below claim only their own runs.
  jobServer.cancelRiemannRun(run.runId, "test");
  const cancelled = (await get(runRoute, run.runId)).body.run;
  assert.equal(cancelled.state, "cancelled");
  assert.equal(cancelled.stageLabel, null, "a terminal run has no stage label");
  assert.equal(cancelled.progressUnit, "trials");
});

// ---------------------------------------------------------------------------------------------------------------
// Real worker runs

const completedRuns = {};

for (const hypothesisId of ["H-ARITH-1", "H-PRIM-1", "H-SPEC-1", ...FOLLOW_ONS]) {
  test(`${hypothesisId}: a real development run through the worker (${hypothesisId === "H-SPEC-1" ? "spectral" : "arith"} provider), a verified report served and its trials paged`, async (t) => {
    t.diagnostic(`process owner: ${scope}`);
    const e = protocolExperiment(hypothesisId, "development", TINY[hypothesisId], `dev-${hypothesisId}`);
    const { run, done } = await runToCompletion(e.experimentRevisionId);
    assert.equal(done.state, "completed", JSON.stringify(done.reason));
    const view = (await get(runRoute, run.runId)).body.run;
    assert.equal(view.stageLabel, null);
    assert.equal(view.progressUnit, "trials");
    assert.equal(view.output.kind, "benchmark-report");
    const served = await get(reportRoute, run.runId);
    assert.equal(served.status, 200, JSON.stringify(served.body).slice(0, 400));
    const r = served.body.report;
    assert.equal(r.schema, REPORT_SCHEMAS[hypothesisId]);
    assert.equal(r.runLabel, `run-${run.runId}`);
    assert.equal(r.governed.configSha256, e.configSha256);
    assert.equal(r.governed.purpose, "development");
    assert.deepEqual(r.governed.testBudget, TINY[hypothesisId]);
    assert.match(r.banner, /^TEST BUDGET/);
    assert.equal(r.heldOutAccessedMoreThanOnce, false);
    assert.equal(r.heldOut, null);
    assert.equal(r.heldOutAccess, null, "a development run reads no held-out data");
    assert.equal(r.claims.performance, "none");
    assert.equal(r.outcome, "completed");
    assert.equal(served.body.trialCount, r.trials.count);
    assert.equal(served.body.artifactId, view.output.artifactId);
    assert.equal(view.processedBytes, String(r.trials.count), "the counter states the verified trial count");
    assert.equal(view.totalBytes, String(r.trials.count));
    if (hypothesisId === "H-ARITH-1") {
      assert.equal(r.trials.count, TINY[hypothesisId].checkpoints.length);
      assert.equal(r.summary.verdicts.violated ?? 0, 0);
      assert.equal(r.summary.verdicts.out_of_scope, 1, "x = 50 is below the theorem's range and says so");
    }
    if (hypothesisId === "H-PRIM-1") assert.equal(r.summary.failures, 0);
    if (FOLLOW_ONS.includes(hypothesisId)) {
      assert.equal(r.summary.firstFailure, null);
      assert.equal(r.summary.verdicts.within_bound, r.summary.instances);
      assert.equal(r.summary.hypothesisResult, "inconclusive", "a development run decides nothing");
      assert.deepEqual(r.descriptor.consequence, TINY[hypothesisId]);
      assert.equal(r.card.decisionStatus, "provisional");
    }
    if (hypothesisId === "H-SPEC-1") {
      assert.equal(r.summary.heldOut.trials, 0);
      assert.deepEqual(r.summary.verdicts, []);
      assert.equal(r.summary.hypothesisResult, "inconclusive", "no verdict without the held-out pass");
      assert.ok(r.summary.selections.length > 0, "selection on development ran");
    }
    const trials = await get(trialsRoute, run.runId, "?limit=200");
    assert.equal(trials.body.trialCount, r.trials.count);
    assert.equal(trials.body.items.length, Math.min(200, r.trials.count));
    if (r.trials.count <= 200) assert.equal(sha(Buffer.from(canonicalNdjson(trials.body.items))), r.trials.ndjsonSha256, "the paged trials are the report's trials");
    const receipt = store.getReceipt(done.receiptId).receipt;
    assert.equal(receipt.research.reportSha256, served.body.reportSha256);
    assert.equal(receipt.research.testBudget, true);
    assert.equal(store.getAttempt(done.attemptId).child.scope, scope);
    assert.equal(rows("riemann_protocol_access_events"), 0, "no development run touches the held-out ledger");
    completedRuns[hypothesisId] = run;
  });
}

function canonicalNdjson(items) {
  return items.map((x) => `${Buffer.from(canonicalizeJcs(x)).toString("utf8")}\n`).join("");
}

test("a tampered report file is 409 report_unverifiable and its bytes are never served", async () => {
  const run = completedRuns["H-ARITH-1"];
  assert.ok(run, "needs the completed H-ARITH-1 run above");
  const stored = store.getResearchReport(run.runId);
  const file = storage.resolveLocator(store.getArtifact(stored.artifactId).locator);
  const original = readFileSync(file);
  const forged = JSON.parse(original.toString("utf8"));
  forged.claims.performance = "10x faster than the sieve";
  chmodSync(file, 0o600);
  writeFileSync(file, Buffer.from(canonicalizeJcs(forged)));
  try {
    const r = await get(reportRoute, run.runId);
    assert.equal(r.status, 409, JSON.stringify(r.body).slice(0, 300));
    assert.equal(r.body.error.code, "SOURCE_CHANGED");
    assert.equal(r.body.error.details.reason, "report_unverifiable");
    assert.equal(r.body.report, undefined);
  } finally {
    writeFileSync(file, original);
    chmodSync(file, 0o400);
  }
  assert.equal((await get(reportRoute, run.runId)).status, 200, "the original bytes verify again");
});

test("structural verification refuses what a digest cannot see: an over-claim, a dropped trial, a held-out trial in a development report", () => {
  const run = completedRuns["H-PRIM-1"];
  assert.ok(run, "needs the completed H-PRIM-1 run above");
  const stored = store.getResearchReport(run.runId);
  const report = JSON.parse(readFileSync(storage.resolveLocator(store.getArtifact(stored.artifactId).locator), "utf8"));
  const texts = cockpitDb().prepare("SELECT canonical_json FROM riemann_research_records WHERE run_id = ? ORDER BY record_index").all(run.runId).map((x) => x.canonical_json);
  const research = store.getResearchRun(run.runId);
  const ctx = { runId: run.runId, research, experiment: store.getProtocolExperiment(research.protocolExperimentId) };
  assert.equal(research.purpose, "development");
  assert.equal(experimentsProblem(report, texts, ctx), null, "the stored report verifies");
  assert.equal(experimentsProblem({ ...report, claims: { ...report.claims, performance: "faster" } }, texts, ctx), "claims");
  assert.equal(experimentsProblem(report, texts.slice(1), ctx), "record_digest");
  const heldOutTrial = JSON.parse(texts[0]);
  heldOutTrial.split = "held-out";
  const forgedTexts = [Buffer.from(canonicalizeJcs(heldOutTrial)).toString("utf8"), ...texts.slice(1)];
  assert.equal(experimentsProblem(report, forgedTexts, ctx), "record_digest", "a changed trial no longer matches the report's digest");
  const reDigested = { ...report, trials: { ...report.trials, ndjsonSha256: sha(forgedTexts.map((x) => `${x}\n`).join("")) } };
  assert.equal(experimentsProblem(reDigested, forgedTexts, ctx), "record_split", "even re-digested, a development report may not hold a held-out trial");
  assert.equal(experimentsProblem({ ...report, heldOutAccessedMoreThanOnce: true }, texts, ctx), "held_out_ledger");
  assert.equal(experimentsProblem({ ...report, runLabel: "run-other" }, texts, ctx), "run_label");
});

test("the follow-on verdict rule is re-derived by the verifier: a development or test-budget report can never claim 'supported', and counts must add up", () => {
  const run = completedRuns["H-NQR-1"];
  assert.ok(run, "needs the completed H-NQR-1 run above");
  const stored = store.getResearchReport(run.runId);
  const report = JSON.parse(readFileSync(storage.resolveLocator(store.getArtifact(stored.artifactId).locator), "utf8"));
  const texts = cockpitDb().prepare("SELECT canonical_json FROM riemann_research_records WHERE run_id = ? ORDER BY record_index").all(run.runId).map((x) => x.canonical_json);
  const research = store.getResearchRun(run.runId);
  const ctx = { runId: run.runId, research, experiment: store.getProtocolExperiment(research.protocolExperimentId) };
  assert.equal(experimentsProblem(report, texts, ctx), null, "the stored report verifies");
  const withSummary = (patch) => ({ ...report, summary: { ...report.summary, ...patch } });
  assert.equal(experimentsProblem(withSummary({ hypothesisResult: "supported" }), texts, ctx), "verdict", "development never supports");
  assert.equal(experimentsProblem(withSummary({ hypothesisResult: "not_supported" }), texts, ctx), "verdict");
  assert.equal(experimentsProblem(withSummary({ hypothesisResult: "proven" }), texts, ctx), "verdict");
  assert.equal(experimentsProblem(withSummary({ instances: report.summary.instances + 1 }), texts, ctx), "summary_count");
  assert.equal(experimentsProblem(withSummary({ verdicts: { ...report.summary.verdicts, bound_violated: 1 }, instances: report.summary.instances + 1 }), texts, ctx), "outcome", "a recorded failure must stop the run");
  assert.equal(experimentsProblem({ ...report, descriptor: { ...report.descriptor, consequence: { exhaustiveLimit: 10_000_000, samplesPerGroup: 256 } } }, texts, ctx), "descriptor");
});

function experimentsProblem(report, texts, ctx) {
  return research.researchReportProblem(report, texts, ctx);
}

test("a provider's self-consistent but over-claiming report is refused before publication: the run fails INTEGRITY_FAILED and nothing is published", async () => {
  const e = protocolExperiment("H-PRIM-1", "development", { bands: [16], perClassPerBand: 1 }, "overclaim");
  const { run } = await experiments.admitExperimentRun(e.experimentRevisionId, `run-${randomUUID()}`, HOST);
  const artifactsBefore = rows("riemann_artifacts");
  const launch = async (input) => {
    const script = path.join(process.cwd(), "scripts/riemann/providers/arith-provider.mjs");
    const ran = spawnSync(process.execPath, [...NODE_FLAGS, script, "--attempt-dir", input.attemptDir], { encoding: "utf8", timeout: 120_000, env: { PATH: process.env.PATH } });
    assert.equal(ran.status, 0, ran.stderr);
    const reportPath = path.join(input.attemptDir, "report.json");
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    report.claims.performance = "Miller–Bach is faster";
    const bytes = Buffer.from(canonicalizeJcs(report));
    writeFileSync(reportPath, bytes);
    const resultPath = path.join(input.attemptDir, "result.json");
    const result = JSON.parse(readFileSync(resultPath, "utf8"));
    assert.equal(result.launchToken, input.launchToken, "the provider names this launch");
    writeFileSync(resultPath, JSON.stringify({ ...result, reportSha256: sha(bytes) }));
    return { pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script, scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
  };
  const done = await execute(run, { launch });
  assert.equal(done.state, "failed");
  assert.equal(done.reason.code, "INTEGRITY_FAILED");
  assert.equal(done.outputArtifactId, null);
  assert.equal(store.getResearchReport(run.runId), null);
  assert.equal(rows("riemann_artifacts"), artifactsBefore, "nothing was published");
  assert.equal((await get(reportRoute, run.runId)).status, 404);
});

test("qualification: the held-out access is on the protocol's ledger before the provider runs; a second qualification is allowed and its report says heldOutAccessedMoreThanOnce", async () => {
  const e = protocolExperiment("H-PRIM-1", "qualification", { bands: [40], perClassPerBand: 1 }, "qual-1");
  assert.equal(e.config.readsHeldOut, true);
  assert.deepEqual(e.config.lane.bands, [40]);
  const first = await runToCompletion(e.experimentRevisionId);
  assert.equal(first.done.state, "completed", JSON.stringify(first.done.reason));
  const ledger = () => cockpitDb().prepare("SELECT * FROM riemann_protocol_access_events WHERE hypothesis_id = 'H-PRIM-1' ORDER BY sequence").all();
  assert.equal(ledger().length, 1);
  assert.equal(ledger()[0].run_id, first.run.runId);
  assert.equal(ledger()[0].outcome, "granted");
  assert.equal(ledger()[0].purpose, "qualification");
  assert.equal(ledger()[0].protocol_sha256, e.config.protocolSha256);
  const events = cockpitDb().prepare("SELECT kind FROM riemann_events WHERE run_id = ? ORDER BY sequence").all(first.run.runId).map((x) => x.kind);
  assert.ok(events.indexOf("protocol.held_out_access") < events.indexOf("state.running"), "recorded in the launch-intent transaction, before the child ran");
  const r1 = (await get(reportRoute, first.run.runId)).body.report;
  assert.equal(r1.governed.purpose, "qualification");
  assert.equal(r1.descriptor.split, "held-out");
  assert.ok(r1.heldOutAccess);
  assert.deepEqual(r1.heldOut, { grantedHeldOutAccesses: 1, priorGrantedAccesses: 0, heldOutAccessedMoreThanOnce: false });
  assert.equal(r1.heldOutAccessedMoreThanOnce, false);

  // Another qualification of the same hypothesis version (a different seed, so a different revision): allowed, flagged.
  const again = protocolExperiment("H-PRIM-1", "qualification", { bands: [40], perClassPerBand: 1 }, "qual-2");
  const second = await runToCompletion(again.experimentRevisionId);
  assert.equal(second.done.state, "completed", JSON.stringify(second.done.reason));
  assert.equal(ledger().length, 2);
  const r2 = (await get(reportRoute, second.run.runId)).body.report;
  assert.equal(r2.heldOutAccessedMoreThanOnce, true);
  assert.deepEqual(r2.heldOut, { grantedHeldOutAccesses: 2, priorGrantedAccesses: 1, heldOutAccessedMoreThanOnce: true });
  assert.equal(store.getReceipt(second.done.receiptId).receipt.research.heldOutAccessedMoreThanOnce, true);
  // The first report still verifies against the ledger as it was when it ran.
  assert.equal((await get(reportRoute, first.run.runId)).body.report.heldOutAccessedMoreThanOnce, false);
});

// ---------------------------------------------------------------------------------------------------------------
// The zeta-zero computation and the atlas's computed layer

test("a zeta-zero computation of 20 zeros through the worker matches the published first ten to 1e-9, and /atlas/computed serves it", async () => {
  const empty = await call(atlasRoute.GET());
  assert.deepEqual(empty.body.zeros, null);
  assert.equal(empty.body.primeCounts, null);
  for (const [body, status, code] of [
    [{ kind: "zeta-zeros", count: "0" }, 422, "SPEC_INVALID"],
    [{ kind: "zeta-zeros", count: "10001" }, 422, "SPEC_INVALID"],
    [{ kind: "zeta-zeros", count: 20 }, 422, "SPEC_INVALID"],
    [{ kind: "prime-counts", count: "20" }, 422, "SPEC_INVALID"],
    [{ kind: "zeta-zeros", count: "20", t1: 50 }, 400, "UNKNOWN_FIELD"],
  ]) {
    const r = await call(computationsRoute.POST(post("/api/riemann/computations", { apiVersion: V, ...body }, { "idempotency-key": `zeta-${randomUUID()}` })));
    assert.equal(r.status, status, JSON.stringify(body));
    assert.equal(r.body.error.code, code);
  }
  const key = `zeta-${randomUUID()}`;
  const admitted = await call(computationsRoute.POST(post("/api/riemann/computations", { apiVersion: V, kind: "zeta-zeros", count: "20" }, { "idempotency-key": key })));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  const run = admitted.body.run;
  assert.equal(run.operation, "benchmark");
  assert.equal(run.computation, "zeta-zeros");
  assert.equal(run.hypothesisId, null);
  assert.equal(run.progressUnit, "zeros");
  assert.equal(run.totalBytes, "20");
  assert.equal(typeof run.stageLabel, "string");
  const replay = await call(computationsRoute.POST(post("/api/riemann/computations", { apiVersion: V, kind: "zeta-zeros", count: "20" }, { "idempotency-key": key })));
  assert.equal(replay.body.run.runId, run.runId);
  const conflict = await call(computationsRoute.POST(post("/api/riemann/computations", { apiVersion: V, kind: "zeta-zeros", count: "21" }, { "idempotency-key": key })));
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");

  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const view = (await get(runRoute, run.runId)).body.run;
  assert.equal(view.processedBytes, "20");
  assert.equal(view.stageLabel, null);
  const report = await get(reportRoute, run.runId);
  assert.equal(report.status, 200, JSON.stringify(report.body).slice(0, 300));
  assert.equal(report.body.report.schema, "riemann-zeta-report/v1");
  assert.equal(report.body.trialCount, 20);
  const atlas = (await call(atlasRoute.GET())).body;
  assert.equal(atlas.primeCounts, null);
  const z = atlas.zeros;
  assert.equal(z.runId, run.runId);
  assert.equal(z.count, 20);
  assert.equal(z.items.length, 20);
  assert.equal(z.artifactId, report.body.artifactId);
  assert.ok(z.maxUncertainty > 0 && z.maxUncertainty < 1e-9);
  assert.ok(z.countChecks.length >= 1 && z.countChecks.every((c) => c.ok && c.formulaN === c.foundN), JSON.stringify(z.countChecks));
  assert.deepEqual(z.items.map((x) => x.index), [...Array(20).keys()].map((i) => i + 1));
  for (const ref of ZETA_ZERO_ORDINATES.values) {
    const item = z.items.find((x) => x.index === ref.index);
    assert.ok(Math.abs(item.t - Number(ref.ordinate)) < 1e-9, `zero ${ref.index}: ${item.t} vs ${ref.ordinate}`);
  }
  assert.ok(Math.abs(z.maxT - z.items[19].t) < 1e-12);
  assert.match(z.method, /Riemann–Siegel/);
});

// ---------------------------------------------------------------------------------------------------------------
// Upload labels

test("an upload's label is a display name of 1–255 UTF-8 bytes, never a path, and becomes its artifact's label", async () => {
  const bytes = Buffer.from(`labelled ${randomUUID()}`);
  const reserve = (label) => call(uploadsRoute.POST(post("/api/riemann/uploads", { apiVersion: V, declaredBytes: String(bytes.length), purpose: "input", ...(label === undefined ? {} : { label }) }, { "idempotency-key": `upload-${randomUUID()}` })));
  const before = rows("riemann_uploads");
  for (const bad of ["", "a/b", "..\\evil", "tab\there", "nul\u0000", "x".repeat(256), "é".repeat(128), 7]) {
    const r = await reserve(bad);
    assert.equal(r.status, 422, JSON.stringify(bad));
    assert.equal(r.body.error.code, "SPEC_INVALID");
  }
  assert.equal(rows("riemann_uploads"), before, "a refused label reserves nothing");
  const longest = `${"é".repeat(127)}a`;
  assert.equal(Buffer.byteLength(longest), 255);
  assert.equal((await reserve(longest)).status, 201, "255 bytes of UTF-8 is accepted");
  const created = await reserve("Field recording · take 2.wav");
  assert.equal(created.status, 201);
  assert.equal(created.body.upload.label, "Field recording · take 2.wav");
  const put = await bytesRoute.PUT(new Request(`${BASE}/api/riemann/uploads/${created.body.upload.uploadId}/bytes`, { method: "PUT", body: bytes, headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) } }), params(created.body.upload.uploadId));
  assert.equal(put.status, 201);
  const artifact = (await put.json()).artifact;
  const list = await call(artifactsRoute.GET(new Request(`${BASE}/api/riemann/artifacts?limit=100`)));
  assert.equal(list.body.items.find((a) => a.artifactId === artifact.artifactId).label, "Field recording · take 2.wav");
  const unlabelled = await reserve(undefined);
  assert.equal(unlabelled.body.upload.label, null);
});

test("on a fresh installation the first run may be a computation: the executor creates its private roots before the real scratch check", async () => {
  // Deploy 244 (2026-12-01): on the live Studio, data/riemann did not exist until an upload created it, so the real
  // scratch check's statfs failed and a zeta computation and every frozen-protocol lane were refused "Scratch
  // filesystem capacity could not be verified". This uses the REAL prepareRiemannTask (only host memory is stubbed)
  // against a root that does not exist yet.
  const { mkdtempSync, existsSync } = await import("node:fs");
  const os = await import("node:os");
  const residency = await import("@/lib/projects/model-residency");
  const previousRoot = process.env.COCKPIT_RIEMANN_ROOT;
  const fresh = path.join(mkdtempSync(path.join(os.tmpdir(), "riemann-fresh-")), "riemann");
  process.env.COCKPIT_RIEMANN_ROOT = fresh;
  try {
    assert.equal(existsSync(fresh), false, "the root does not exist before the run");
    const admitted = await call(computationsRoute.POST(post("/api/riemann/computations", { apiVersion: V, kind: "zeta-zeros", count: "10" }, { "idempotency-key": `fresh-${randomUUID()}` })));
    assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
    const realPrepare = (input) => residency.prepareRiemannTask(input, { readHostMemory: () => ({ availableGb: 64 }) });
    const done = await execute(admitted.body.run, { prepare: realPrepare });
    assert.equal(done.state, "completed", JSON.stringify(done.reason ?? done));
    assert.equal(existsSync(path.join(fresh, "attempts")), true);
  } finally {
    if (previousRoot === undefined) delete process.env.COCKPIT_RIEMANN_ROOT; else process.env.COCKPIT_RIEMANN_ROOT = previousRoot;
  }
});
