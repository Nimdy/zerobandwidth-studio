// CUSTOM RESEARCH (2026-12-01): an operator's own U- hypothesis frozen inside an experiment revision's configuration,
// run on registered operators through the unchanged worker, verified, and judged by a user-defined criterion.
//
// Held here: the U- namespace never collides with a frozen H-* record; preview writes nothing and names the exact
// configuration SHA-256; freeze is all-or-nothing per sweep and replays identical configurations; numeric parameters,
// sweeps and criteria are bounded and enumerated (no expression, code or path survives); a custom compression revision
// and a custom operator revision run through the real worker and providers; the verdict is the pure function of the
// verified report, labelled user-defined and never "supported"/"qualified"; and — the boundary the owner asked for — a
// custom run can never be read as, or satisfy, an H-* qualification or the adaptive-pcm/v1 admission evidence, and a
// custom operator revision can never read a frozen protocol's held-out data. Isolated database and storage
// (tests/setup.mjs). No GPU.
import { test, before, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/riemann/store-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const experiments = await import("@/lib/riemann/experiment-server");
const custom = await import("@/lib/riemann/custom-research");
const customServer = await import("@/lib/riemann/custom-research-server");
const results = await import("@/lib/riemann/results-server");
const uiResults = await import("@/lib/riemann/ui/results");
const flow = await import("@/lib/riemann/ui/custom-flow");
const profileServer = await import("@/lib/riemann/profiles-server");
const { evaluateHCmp2 } = await import("@/lib/riemann/benchmarks/h-cmp-2");
const experimentsRoute = await import("@/app/api/riemann/experiments/route");
const experimentRunsRoute = await import("@/app/api/riemann/experiments/[id]/runs/route");
const reportRoute = await import("@/app/api/riemann/runs/[id]/report/route");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const params = (id) => ({ params: Promise.resolve({ id }) });
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });
const rows = (table) => cockpitDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

before(async () => {
  if (!(await proc.riemannScopeAvailable())) process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit";
});

function post(pathname, body, headers = {}) {
  return new Request(`${BASE}${pathname}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(promise) {
  const response = await promise;
  return { status: response.status, body: await response.json() };
}
async function execute(run) {
  const ctx = { workerName: "riemann-custom-test", owner: randomUUID(), generation: jobs.bootWorkerGeneration("riemann-custom-test"), leaseMs: 60_000, heartbeatMs: 1_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId, "the admitted run is the claimed job");
  await executor.runRiemannTaskJob(job, ctx, { reserve, prepare: async () => prepared, pollMs: 50 });
  return store.getRun(run.runId);
}
async function fixture(generatorId, length, seed = String(Math.floor(Math.random() * 1e12))) {
  return (await experiments.createFixture({ generatorId, seed, byteLength: String(length) }, `fx-${randomUUID()}`)).artifact;
}
async function datasetRevision(artifacts, family, rule) {
  const ds = experiments.createDataset({ label: `custom ${randomUUID().slice(0, 8)}`, purpose: "benchmark" }, null).dataset;
  return (await experiments.createDatasetRevision(ds.datasetId, {
    expectedParentRevisionId: null, splitRule: rule,
    entries: artifacts.map((a, i) => ({ artifactId: a.artifactId, expectedSha256: a.sha256, family, sourceGroup: `g/${i}` })),
  }, null)).revision;
}
const hyp = (id = "U-shuffle-helps", extra = {}) => ({ id, title: "Byte shuffle before zstd helps my integers", statement: "On my own integer files, a byte shuffle before zstd/v1@3 makes delivered bytes smaller than zstd/v1@3 alone.", stoppingRule: "One run; a loss closes it.", ...extra });
const freeze = (customBody, preview = false, key = null) => call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, custom: customBody, ...(preview ? { preview: true } : {}) }, key ? { "idempotency-key": key } : {})));
const revisionsCount = () => rows("riemann_experiment_revisions") + rows("riemann_protocol_experiments");
const NQR = (extra = {}) => ({
  hypothesis: hyp("U-nqr-small", { title: "n(q) stays far below (log q)² for small q", statement: "For every prime q up to my limit, the least non-residue stops below a tenth of (log q)²." }),
  method: "operator", operatorId: "H-NQR-1", parameters: { exhaustiveLimit: 3000, samplesPerGroup: 2 }, sweep: null, seed: "nqr-1",
  criteria: [{ metric: "violations", comparator: "==", threshold: 0, scope: "aggregate" }, { metric: "max_stop_ratio", comparator: "<", threshold: 1, scope: "aggregate" }],
  budget: { profileId: "baseline-cpu/v1" }, parentExperimentRevisionId: null, ...extra,
});

// ── Pure validation ───────────────────────────────────────────────────────────────────────────────────────────────

test("a user hypothesis id lives in the U- namespace: never an H-* id, a path or free text", () => {
  for (const ok of ["U-ab", "U-my-question-2", `U-${"a".repeat(48)}`]) assert.ok(custom.isUserHypothesisId(ok), ok);
  for (const bad of ["H-CMP-2", "H-NQR-1", "u-lower", "U-", "U-a", "U-Upper", "U-x/../y", "U-a b", "U--", "U-ab-", `U-${"a".repeat(49)}`, "", null, 7]) {
    assert.equal(custom.isUserHypothesisId(bad), false, String(bad));
  }
  const r = custom.checkUserHypothesis({ id: "H-CMP-2", title: "t", statement: "s", stoppingRule: "r" });
  assert.equal(r.ok, false);
  assert.equal(custom.checkUserHypothesis({ id: "U-ok", title: "t", statement: "s\u0007", stoppingRule: "r" }).ok, false, "control characters refused");
  assert.equal(custom.checkUserHypothesis({ id: "U-ok", title: "t", statement: "s", stoppingRule: "r", code: "x" }).ok, false, "unknown member refused");
});

test("operator parameters, sweeps and criteria are enumerated and bounded; nothing else is accepted", () => {
  const nqr = custom.customOperator("H-NQR-1");
  assert.equal(custom.checkOperatorParameters(nqr, { exhaustiveLimit: 3000, samplesPerGroup: 2 }).ok, true);
  assert.equal(custom.checkOperatorParameters(nqr, { exhaustiveLimit: 10_000_001, samplesPerGroup: 2 }).ok, false, "above the frozen development scope");
  assert.equal(custom.checkOperatorParameters(nqr, { exhaustiveLimit: "3000", samplesPerGroup: 2 }).ok, false, "a string is not a number");
  assert.equal(custom.checkOperatorParameters(nqr, { exhaustiveLimit: 3000, samplesPerGroup: 2, expr: "1+1" }).ok, false, "unknown parameter");
  assert.equal(custom.checkOperatorParameters(nqr, { exhaustiveLimit: 3000.5, samplesPerGroup: 2 }).ok, false);
  const prim = custom.customOperator("H-PRIM-1");
  assert.equal(custom.checkOperatorParameters(prim, { bands: [16, 24], perClassPerBand: 3 }).ok, true);
  assert.equal(custom.checkOperatorParameters(prim, { bands: [40], perClassPerBand: 3 }).ok, false, "a held-out band is never a custom band");
  assert.equal(custom.checkSweep(nqr, { parameter: "exhaustiveLimit", values: [1000, 2000] }).ok, true);
  assert.equal(custom.checkSweep(nqr, { parameter: "exhaustiveLimit", values: [2000, 1000] }).ok, false, "ascending");
  assert.equal(custom.checkSweep(nqr, { parameter: "exhaustiveLimit", values: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => 1000 * x) }).ok, false, `at most ${custom.SWEEP_MAX_POINTS} points`);
  assert.equal(custom.checkSweep(prim, { parameter: "bands", values: [16, 24] }).ok, false, "bands are not sweepable");
  assert.equal(custom.checkCriteria("operator", "H-NQR-1", [{ metric: "violations", comparator: "==", threshold: 0 }]).ok, true);
  assert.equal(custom.checkCriteria("operator", "H-PRIM-1", [{ metric: "max_stop_ratio", comparator: "<", threshold: 1 }]).ok, false, "a metric the operator's report does not record");
  assert.equal(custom.checkCriteria("dataset-arms", null, [{ metric: "candidate_bytes", comparator: "=>", threshold: 1 }]).ok, false);
  assert.equal(custom.checkCriteria("dataset-arms", null, [{ metric: "candidate_bytes", comparator: "<=", threshold: Infinity }]).ok, false);
  assert.equal(custom.checkCriteria("dataset-arms", null, [{ metric: "x => process.exit()", comparator: "<=", threshold: 1 }]).ok, false);
  assert.deepEqual(flow.parseSweepValues("1000, 2000, 3000"), [1000, 2000, 3000]);
  assert.equal(flow.parseSweepValues("1e3, 2000"), null, "digits only, never an exponent or expression");
  assert.equal(flow.parseSweepValues("2**10"), null);
});

const T = (fileId, armId, outputBytes, extra = {}) => ({ fileId, armId, phase: "timed", outcome: "ok", outputBytes: String(outputBytes), encodeNs: "2000000", decodeNs: "1000000", restorationVerified: true, independentVerification: "passed", ...extra });

test("the compression verdict is a pure function of the verified trials: met, not met, and undetermined on a missing cell", () => {
  const trials = [T("a", "cand", 90), T("a", "base", 100), T("b", "cand", 120), T("b", "base", 100)];
  const plan = (criteria) => ({ candidateArmId: "cand", baselineArmId: "base", criteria });
  const agg = custom.evaluateCompressionCriteria(trials, plan([{ metric: "size_ratio_vs_baseline", comparator: "<=", threshold: 1.06, scope: "aggregate" }]));
  assert.equal(agg.verdict, "met");
  assert.equal(agg.criteria[0].observed, 210 / 200);
  assert.equal(agg.qualified, false);
  assert.equal(agg.label, "user-defined criterion");
  const every = custom.evaluateCompressionCriteria(trials, plan([{ metric: "size_ratio_vs_baseline", comparator: "<=", threshold: 1, scope: "every_file" }]));
  assert.equal(every.verdict, "not_met", "file b is 1.2× the baseline");
  assert.equal(every.criteria[0].observed, 1.2);
  const failed = custom.evaluateCompressionCriteria([T("a", "cand", 90, { outcome: "failed", restorationVerified: false }), T("a", "base", 100)], plan([{ metric: "candidate_bytes", comparator: "<=", threshold: 1000, scope: "aggregate" }]));
  assert.equal(failed.verdict, "undetermined", "a failed cell is never measured as a size");
  const fraction = custom.evaluateCompressionCriteria([T("a", "cand", 90), T("a", "cand", 90, { restorationVerified: false })], plan([{ metric: "restoration_verified_fraction", comparator: ">=", threshold: 1, scope: "aggregate" }]));
  assert.equal(fraction.criteria[0].observed, 0.5);
  assert.equal(fraction.verdict, "not_met");
  const time = custom.evaluateCompressionCriteria(trials, plan([{ metric: "median_encode_ms", comparator: "<=", threshold: 2, scope: "every_file" }]));
  assert.equal(time.verdict, "met");
  assert.equal(custom.customVerdictLabel("met"), "Criterion met (user-defined)");
  for (const word of ["met", "not_met", "undetermined"]) assert.doesNotMatch(custom.customVerdictLabel(word), /supported|qualif|admit/i);
});

test("the operator verdict reads the metrics the report records; a truncated run is undetermined", () => {
  const report = { outcome: "completed", wallNs: 2.5e9, summary: { instances: 400, verdicts: { within_bound: 400, bound_violated: 0, undecided: 0, method_disagreement: 0 }, groups: [{ maxRatioApprox: 0.2 }, { maxRatioApprox: 0.31 }] } };
  const plan = (criteria) => ({ operatorId: "H-NQR-1", criteria });
  const v = custom.evaluateOperatorCriteria(report, plan([
    { metric: "violations", comparator: "==", threshold: 0, scope: "aggregate" }, { metric: "max_stop_ratio", comparator: "<", threshold: 0.3, scope: "aggregate" },
    { metric: "instances", comparator: ">=", threshold: 400, scope: "aggregate" }, { metric: "wall_seconds", comparator: "<=", threshold: 3, scope: "aggregate" },
  ]));
  assert.deepEqual(v.criteria.map((c) => c.met), [true, false, true, true]);
  assert.equal(v.criteria[1].observed, 0.31);
  assert.equal(v.verdict, "not_met");
  assert.equal(custom.evaluateOperatorCriteria({ ...report, outcome: "truncated" }, plan([{ metric: "violations", comparator: "==", threshold: 0, scope: "aggregate" }])).verdict, "undetermined");
});

// ── Routes: preview, freeze, replay, refusals ─────────────────────────────────────────────────────────────────────

test("preview writes nothing and names the exact configuration SHA-256; freeze registers that configuration and replays it", async () => {
  const before = revisionsCount();
  const p = await freeze(NQR(), true);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(revisionsCount(), before, "a preview creates no revision");
  assert.equal(p.body.preview.revisions.length, 1);
  const [{ configSha256, config, existingRevisionId }] = p.body.preview.revisions;
  assert.match(configSha256, /^[0-9a-f]{64}$/);
  assert.equal(existingRevisionId, null);
  assert.equal(config.schema, custom.CUSTOM_CONFIG_SCHEMA);
  assert.equal(config.hypothesisId, "U-nqr-small");
  assert.equal(config.operatorId, "H-NQR-1");
  assert.equal(config.qualification, false);
  assert.equal(config.readsHeldOut, false);
  assert.deepEqual(config.lane, { split: "development", scope: { exhaustiveLimit: 3000, samplesPerGroup: 2 } });
  const key = `custom-${randomUUID()}`;
  const f = await freeze(NQR(), false, key);
  assert.equal(f.status, 201, JSON.stringify(f.body));
  assert.equal(f.body.experimentRevision.configSha256, configSha256, "the frozen SHA-256 is the previewed one");
  assert.equal(f.body.experimentRevision.kind, "custom");
  assert.equal(f.body.experimentRevision.hypothesisId, "U-nqr-small");
  assert.equal(revisionsCount(), before + 1);
  const again = await freeze(NQR(), false);
  assert.equal(again.body.experimentRevision.experimentRevisionId, f.body.experimentRevision.experimentRevisionId, "an identical configuration replays its revision");
  const p2 = await freeze(NQR(), true);
  assert.equal(p2.body.preview.revisions[0].existingRevisionId, f.body.experimentRevision.experimentRevisionId, "the preview says it would replay");
  const conflict = await freeze(NQR({ seed: "other" }), false, key);
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
  const listed = await call(experimentsRoute.GET(new Request(`${BASE}/api/riemann/experiments?limit=100`)));
  const mine = listed.body.items.find((i) => i.experimentRevisionId === f.body.experimentRevision.experimentRevisionId);
  assert.equal(mine.kind, "custom");
  assert.equal(mine.userDefined, true);
  assert.deepEqual(mine.config, config, "the listing carries the frozen configuration for clone and export");
  assert.equal(flow.parseCustomRevisions(listed.body).some((r) => r.experimentRevisionId === mine.experimentRevisionId), true);
});

test("the route refuses what is not a bounded, enumerated custom request, before anything is written", async () => {
  const before = revisionsCount();
  const cases = [
    [{ ...NQR(), hypothesis: hyp("H-NQR-1") }, "SPEC_INVALID"],
    [{ ...NQR(), operatorId: "H-SPEC-1" }, "SPEC_INVALID"],
    [{ ...NQR(), operatorId: "H-CRYPTO-1" }, "SPEC_INVALID"],
    [{ ...NQR(), parameters: { exhaustiveLimit: 10_000_001, samplesPerGroup: 2 } }, "SPEC_INVALID"],
    [{ ...NQR(), parameters: { exhaustiveLimit: 3000, samplesPerGroup: 2, script: "rm -rf /" } }, "SPEC_INVALID"],
    [{ ...NQR(), command: "ls" }, "UNKNOWN_FIELD"],
    [{ ...NQR(), evaluation: "held_out" }, "UNKNOWN_FIELD"],
    [{ ...NQR(), criteria: [{ metric: "violations", comparator: "==", threshold: "0" }] }, "SPEC_INVALID"],
    [{ ...NQR(), budget: { profileId: "proof-export-cpu/v1" } }, "SPEC_INVALID"],
    [{ ...NQR(), parentExperimentRevisionId: randomUUID() }, "NOT_FOUND"],
    [{ ...NQR(), method: "python" }, "SPEC_INVALID"],
  ];
  for (const [body, code] of cases) {
    const r = await freeze(body, false);
    assert.equal(r.body.error?.code, code, JSON.stringify(body).slice(0, 160));
  }
  const frozenWithPreview = await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId: "H-NQR-1", purpose: "development", seed: "x", budget: { profileId: "baseline-cpu/v1" }, preview: true })));
  assert.equal(frozenWithPreview.body.error.code, "UNKNOWN_FIELD", "a frozen-protocol body never mixes with the custom route");
  const frozenUser = await call(experimentsRoute.POST(post("/api/riemann/experiments", { apiVersion: V, hypothesisId: "U-nqr-small", purpose: "development", seed: "x", budget: { profileId: "baseline-cpu/v1" } })));
  assert.equal(frozenUser.body.error.details.reason, "unknown_hypothesis", "a U- id is never a frozen hypothesis");
  assert.equal(revisionsCount(), before, "no refusal wrote anything");
});

test("a sweep freezes one revision per point in one transaction, sharing one sweep identity", async () => {
  const body = NQR({ hypothesis: hyp("U-nqr-sweep", { title: "sweep" }), sweep: { parameter: "exhaustiveLimit", values: [500, 1000, 2000] } });
  const before = revisionsCount();
  const p = await freeze(body, true);
  assert.equal(p.body.preview.revisions.length, 3);
  assert.equal(revisionsCount(), before);
  const f = await freeze(body, false);
  assert.equal(f.status, 201, JSON.stringify(f.body));
  const revs = f.body.experimentRevisions;
  assert.equal(revs.length, 3);
  assert.deepEqual(revs.map((r) => r.parameters.exhaustiveLimit), [500, 1000, 2000]);
  assert.deepEqual(revs.map((r) => r.sweep.pointIndex), [0, 1, 2]);
  assert.equal(new Set(revs.map((r) => r.sweep.sweepSha256)).size, 1);
  assert.equal(new Set(revs.map((r) => r.configSha256)).size, 3);
  assert.deepEqual(revs.map((r) => r.configSha256), p.body.preview.revisions.map((r) => r.configSha256));
  const bad = await freeze(NQR({ hypothesis: hyp("U-nqr-sweep2"), sweep: { parameter: "exhaustiveLimit", values: [500, 20_000_000] } }), false);
  assert.equal(bad.body.error.code, "SPEC_INVALID");
  assert.equal(revisionsCount(), before + 3, "an invalid sweep point writes no point at all");
});

// ── Through the worker ───────────────────────────────────────────────────────────────────────────────────────────

const state = {};

test("a custom operator revision runs through the worker on the operator's development scope; its verdict is user-defined", async () => {
  const f = await freeze(NQR(), false);
  const rev = f.body.experimentRevision;
  const admitted = await call(experimentRunsRoute.POST(post(`/api/riemann/experiments/${rev.experimentRevisionId}/runs`, { apiVersion: V }, { "idempotency-key": `run-${randomUUID()}` }), params(rev.experimentRevisionId)));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  assert.equal(admitted.body.run.hypothesisId, "U-nqr-small");
  assert.equal(store.runStageLabel({ state: "running", stage: "benchmarking", stopRequested: false, operation: "benchmark" }, { kind: "protocol-experiment", lane: "U-nqr-small", configSha256: rev.configSha256 }),
    "Running the custom experiment U-nqr-small", "never called a frozen protocol");
  const done = await execute(admitted.body.run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const served = await call(reportRoute.GET(new Request(`${BASE}/x`), params(done.id)));
  assert.equal(served.status, 200, JSON.stringify(served.body).slice(0, 300));
  const report = served.body.report;
  assert.equal(report.schema, "riemann-conseq-report/v1");
  assert.equal(report.hypothesis.id, "H-NQR-1", "the report names the operator that ran");
  assert.deepEqual(report.descriptor.consequence, { exhaustiveLimit: 3000, samplesPerGroup: 2 });
  assert.equal(report.governed.purpose, "development");
  assert.equal(report.governed.testBudget, null);
  assert.equal(report.heldOut, null);
  assert.equal(report.summary.hypothesisResult, "inconclusive", "the frozen word decides nothing on development");
  assert.equal(rows("riemann_protocol_access_events"), 0, "a custom revision never touches a protocol's held-out ledger");
  const page = await results.resultsPage({ limit: 100 });
  const item = page.items.find((i) => i.runId === done.id);
  assert.equal(item.hypothesisId, "U-nqr-small");
  assert.equal(item.userDefined, true);
  assert.equal(item.hypothesisResult, null, "never the frozen vocabulary");
  assert.equal(item.userCriterion.qualified, false);
  assert.equal(item.userCriterion.label, "user-defined criterion");
  const verdict = customServer.customVerdictOfReport(customServer.customConfigOfRun(done.id), report);
  assert.equal(item.userCriterion.verdict, verdict.verdict);
  assert.equal(verdict.criteria[0].observed, 0);
  const entries = uiResults.parseResults(page).items;
  assert.equal(uiResults.hypothesisStatus(entries, "H-NQR-1").latest, null, "the frozen H-NQR-1 lane inherits nothing from a custom run");
  assert.match(uiResults.hypothesisVerdict(entries.find((e) => e.runId === done.id)).label, /\(user-defined\)$/);
  // Reproduce: the same frozen revision runs again (a new run, the same configuration).
  const again = await call(experimentRunsRoute.POST(post(`/api/riemann/experiments/${rev.experimentRevisionId}/runs`, { apiVersion: V }, { "idempotency-key": `run-${randomUUID()}` }), params(rev.experimentRevisionId)));
  assert.equal(again.status, 202);
  assert.notEqual(again.body.run.runId, done.id);
  const second = await execute(again.body.run);
  assert.equal(second.state, "completed");
  const r2 = (await call(reportRoute.GET(new Request(`${BASE}/x`), params(second.id)))).body.report;
  assert.equal(r2.summary.instances, report.summary.instances, "reproduced: the same frozen configuration, the same instances");
  assert.deepEqual(r2.summary.verdicts, report.summary.verdicts);
  state.operatorRevision = rev;
});

test("LINEAGE: a U- hypothesis is a hypothesis node labelled user-defined, from its frozen revision; an unfrozen U- id is never invented (walkthrough defect 8, mutation-checked)", async () => {
  const lineage = await import("@/lib/riemann/lineage-server");
  const f = await freeze(NQR({ hypothesis: hyp("U-lineage-node", { title: "A lineage node for my own question", statement: "The stop ratio stays below one." }), seed: "lineage-1" }), false);
  assert.equal(f.status, 201, JSON.stringify(f.body));
  const revisionId = f.body.experimentRevision.experimentRevisionId;
  const graph = lineage.lineage(revisionId);
  const node = graph.nodes.find((n) => n.id === "hypothesis:U-lineage-node");
  assert.ok(node, `the experiment's U- hypothesis is drawn: ${JSON.stringify(graph.nodes.map((n) => n.id))}`);
  assert.equal(node.kind, "hypothesis", "the same node kind as the frozen hypotheses");
  assert.equal(node.label, "U-lineage-node · A lineage node for my own question (user-defined)");
  assert.match(node.status, /^user-defined; frozen in revision /);
  assert.match(node.status, /never a qualification/);
  assert.ok(graph.edges.some((e) => e.from === `experiment:${revisionId}` && e.to === "hypothesis:U-lineage-node" && e.kind === "tests" && e.basis === "recorded"));
  const bySubject = lineage.lineage("U-lineage-node");
  assert.equal(bySubject.subject.id, "hypothesis:U-lineage-node", "the U- id is a lineage subject");
  assert.ok(bySubject.nodes.some((n) => n.id === `experiment:${revisionId}`), "and reaches the revision that froze it");
  assert.throws(() => lineage.lineage("U-never-frozen-here"), (error) => error.code === "NOT_FOUND", "a U- id no revision froze is not a node");
});

test("clone: a changed parameter freezes a NEW revision whose parent is the original; the original is unchanged", async () => {
  const original = state.operatorRevision ?? (await freeze(NQR(), false)).body.experimentRevision;
  const listed = flow.parseCustomRevisions((await call(experimentsRoute.GET(new Request(`${BASE}/api/riemann/experiments?limit=100`)))).body);
  const rev = listed.find((r) => r.experimentRevisionId === original.experimentRevisionId);
  const form = flow.formFromRevision(rev);
  assert.equal(form.parentExperimentRevisionId, original.experimentRevisionId);
  form.parameters = { ...form.parameters, exhaustiveLimit: "4000" };
  const built = flow.buildCustomRequest(form);
  assert.equal(built.ok, true, JSON.stringify(built.problems));
  const cloned = await freeze(built.request.custom, false);
  assert.equal(cloned.status, 201, JSON.stringify(cloned.body));
  const c = cloned.body.experimentRevision;
  assert.notEqual(c.experimentRevisionId, original.experimentRevisionId);
  assert.notEqual(c.configSha256, original.configSha256);
  assert.equal(c.parentExperimentRevisionId, original.experimentRevisionId);
  assert.equal(c.parameters.exhaustiveLimit, 4000);
  assert.equal(store.getProtocolExperiment(original.experimentRevisionId).configSha256, original.configSha256, "the original revision is untouched");
});

test("a custom operator revision can never read held-out data, even with a tampered stored configuration (mutation-checked guard)", async () => {
  const { customConfigs } = customServer;
  const [config] = customConfigs(NQR({ hypothesis: hyp("U-tamper"), seed: "tamper" }));
  const tampered = { ...config, purpose: "qualification", readsHeldOut: true, splits: ["held_out"], ledgerPurpose: "qualification", lane: { split: "held-out", scope: { exhaustiveLimit: 0, samplesPerGroup: 2 } } };
  const record = store.riemannWrite(() => store.insertProtocolExperiment({ hypothesisId: "U-tamper", hypothesisVersion: 1, protocolSha256: config.protocolSha256, purpose: "qualification", config: tampered }));
  const before = rows("riemann_runs");
  const r = await call(experimentRunsRoute.POST(post(`/api/riemann/experiments/${record.experimentRevisionId}/runs`, { apiVersion: V }, { "idempotency-key": `run-${randomUUID()}` }), params(record.experimentRevisionId)));
  assert.equal(r.body.error?.code, "SPEC_INVALID", JSON.stringify(r.body));
  assert.equal(r.body.error.details.reason, "held_out_refused");
  assert.equal(rows("riemann_runs"), before, "nothing admitted");
  assert.equal(rows("riemann_protocol_access_events"), 0);
});

test("a custom compression revision over the operator's own data runs through the worker and is judged by its criterion", async () => {
  const files = [await fixture("monotone-u16le", 20_000), await fixture("monotone-u16le", 24_000), await fixture("monotone-u16le", 28_000)];
  const revision = await datasetRevision(files, "integer-sequence", { seed: "c1", heldOutFraction: 0, developmentFraction: 0 });
  const body = {
    hypothesis: hyp(), method: "dataset-arms", datasetRevisionId: revision.revisionId,
    candidateArmId: "research:byte_shuffle.v1/w2+zstd/v1@3", baselineArmId: "zstd/v1@3", controlArmIds: ["raw/v1"], evaluation: "development", repetitions: 2, seed: "c-1",
    criteria: [{ metric: "size_ratio_vs_baseline", comparator: "<=", threshold: 100, scope: "aggregate" }, { metric: "restoration_verified_fraction", comparator: ">=", threshold: 1, scope: "every_file" }],
    budget: { profileId: "baseline-cpu/v1" }, parentExperimentRevisionId: null,
  };
  const f = await freeze(body, false);
  assert.equal(f.status, 201, JSON.stringify(f.body));
  const rev = f.body.experimentRevision;
  assert.deepEqual(rev.arms, ["raw/v1", "research:byte_shuffle.v1/w2+zstd/v1@3", "zstd/v1@3"]);
  assert.equal(rev.baselineArmId, "zstd/v1@3");
  const { run } = await experiments.admitExperimentRun(rev.experimentRevisionId, `run-${randomUUID()}`, HOST);
  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const served = await call(reportRoute.GET(new Request(`${BASE}/x`), params(done.id)));
  assert.equal(served.status, 200);
  assert.equal(served.body.report.recipe.baselineArmId, "zstd/v1@3", "the user's baseline is the report's pairing baseline");
  const item = (await results.resultsPage({ limit: 100 })).items.find((i) => i.runId === done.id);
  assert.equal(item.userDefined, true);
  assert.equal(item.hypothesisResult, null);
  assert.equal(item.userCriterion.verdict, "met");
  assert.ok(item.headline.length > 0);
  const bad = await freeze({ ...body, candidateArmId: "research:adaptive.v1/pcm+zstd/v1@3+native:zbr_samples/abi1" }, false);
  assert.equal(bad.body.error.code, "CODEC_UNSUPPORTED", "a kernel arm belongs to H-CMP-3's frozen lane only");
  const badArm = await freeze({ ...body, candidateArmId: "research:../../etc/passwd+zstd/v1@3" }, false);
  assert.equal(badArm.body.error.code, "CODEC_UNSUPPORTED");
});

test("THE BOUNDARY: a custom held-out run whose data satisfies H-CMP-2's frozen rule is still never H-CMP-2 evidence nor a qualification (mutation-checked)", async () => {
  const wavs = [];
  for (let i = 0; i < 6; i++) wavs.push(await fixture("pcm-wav-s16-stereo", 24_000 + 1000 * i, String(810_000 + i)));
  const revision = await datasetRevision(wavs, "pcm-wav", { seed: "bnd", heldOutFraction: 0.999, developmentFraction: 0 });
  assert.ok(revision.entries.filter((e) => e.split === "held_out").length >= 4);
  const f = await freeze({
    hypothesis: hyp("U-adaptive-on-my-audio", { title: "adaptive beats zstd on my audio" }), method: "dataset-arms", datasetRevisionId: revision.revisionId,
    candidateArmId: "research:adaptive.v1/pcm+zstd/v1@3", baselineArmId: "zstd/v1@3", controlArmIds: [], evaluation: "held_out", repetitions: 1, seed: "7",
    criteria: [{ metric: "size_ratio_vs_baseline", comparator: "<=", threshold: 0.95, scope: "aggregate" }], budget: { profileId: "baseline-cpu/v1" }, parentExperimentRevisionId: null,
  }, false);
  assert.equal(f.status, 201, JSON.stringify(f.body));
  const rev = f.body.experimentRevision;
  assert.equal(rev.hypothesisId, "U-adaptive-on-my-audio");
  const { run } = await experiments.admitExperimentRun(rev.experimentRevisionId, `run-${randomUUID()}`, HOST);
  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const report = (await call(reportRoute.GET(new Request(`${BASE}/x`), params(done.id)))).body.report;
  // The data itself would satisfy the frozen rule: the refusals below are the namespace boundary, not the numbers.
  assert.equal(evaluateHCmp2(report.trials).verdict, "supported");
  let refused = null;
  try { await profileServer.verifyProfileEvidence(done.id); } catch (error) { refused = error; }
  assert.ok(refused, "a custom run is never adaptive-pcm/v1 admission evidence");
  assert.equal(refused.details.reason, "evidence_wrong_hypothesis");
  const eligibility = await profileServer.profileEligibility();
  assert.equal(eligibility.eligible, false, "no custom run makes the profile eligible");
  assert.equal(eligibility.evidenceRunId, null);
  const item = (await results.resultsPage({ limit: 100 })).items.find((i) => i.runId === done.id);
  assert.equal(item.hypothesisId, "U-adaptive-on-my-audio");
  assert.equal(item.hypothesisResult, null, "the frozen H-CMP-2 verdict is never read for a custom run");
  assert.equal(item.userCriterion.verdict, "met");
  assert.equal(item.userCriterion.qualified, false);
  const entries = uiResults.parseResults({ items: [item] }).items;
  assert.equal(uiResults.hypothesisStatus(entries, "H-CMP-2").latest, null, "the H-CMP-2 workbench inherits nothing");
  assert.doesNotMatch(uiResults.hypothesisVerdict(entries[0]).label, /^Supported|qualif/i);
});
