// The atlas computations (zeta-domain, hardy-z, prime-counting): admitted by POST /api/riemann/computations with an
// Idempotency-Key, bounds refused before anything is recorded, run through the shared worker with the real zeta
// provider in its own scope (or the labelled test-only rlimit fallback), the report verified before publication and
// again before /atlas/computed and /atlas/layers/[runId] serve it. Values checked against known constants: ζ(2) = π²/6,
// ζ(3), ζ at the first zero, the first zero's bracket from Z(t), π(10^6) = 78,498, li(10^6) and R(10^6), and the
// Schoenfeld band containing the ψ enclosure. Isolated database and storage (tests/setup.mjs). No GPU.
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
const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const atlas = await import("@/lib/riemann/atlas-server");
const { logSpacedPoints, logarithmicIntegral, riemannR } = await import("@/lib/riemann/research/atlas/prime-counting");
const computationsRoute = await import("@/app/api/riemann/computations/route");
const atlasRoute = await import("@/app/api/riemann/atlas/computed/route");
const layerRoute = await import("@/app/api/riemann/atlas/layers/[runId]/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const reportRoute = await import("@/app/api/riemann/runs/[id]/report/route");
const capabilitiesRoute = await import("@/app/api/riemann/capabilities/route");
const resultsRoute = await import("@/app/api/riemann/results/route");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const FIRST_ZERO = 14.134725141734694;
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });

before(async () => {
  if (!(await proc.riemannScopeAvailable())) process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit";
});

function post(body, key = `atlas-${randomUUID()}`) {
  return new Request(`${BASE}/api/riemann/computations`, { method: "POST", body: JSON.stringify({ apiVersion: V, ...body }), headers: { "content-type": "application/json", "idempotency-key": key } });
}
async function call(promise, cache = "no-store") {
  const response = await promise;
  const body = await response.json();
  assert.equal(response.headers.get("cache-control"), cache);
  assert.equal(body.apiVersion, V);
  assert.equal(typeof body.requestId, "string");
  return { status: response.status, body };
}
const params = (id, name = "id") => ({ params: Promise.resolve({ [name]: id }) });
const rows = (table) => cockpitDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

async function execute(run) {
  const workerName = "riemann-atlas-worker-test";
  const ctx = { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 1_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId, "the admitted run is the claimed job");
  await executor.runRiemannTaskJob(job, ctx, { reserve, prepare: async () => prepared, pollMs: 50 });
  return store.getRun(run.runId);
}

async function admitAndRun(body) {
  const admitted = await call(computationsRoute.POST(post(body)));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  const done = await execute(admitted.body.run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  return admitted.body.run;
}

async function layerOf(runId) {
  const r = await call(layerRoute.GET(new Request(`${BASE}/x`), params(runId, "runId")), "private, max-age=31536000, immutable");
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  return r.body.layer;
}

// ---------------------------------------------------------------------------------------------------------------

test("capabilities name the three atlas computations with their limits, additively beside zetaZeros", async () => {
  const caps = (await call(capabilitiesRoute.GET())).body.computations;
  assert.equal(caps.zetaZeros.available, true);
  assert.equal(caps.zetaDomain.available, true);
  assert.deepEqual(caps.zetaDomain.limits.sigma, [0, 4]);
  assert.equal(caps.zetaDomain.limits.maxCells, 262144);
  assert.equal(caps.zetaDomain.limits.functionalEquation, false);
  assert.deepEqual(caps.hardyZ.limits.t, [0, 10000]);
  assert.equal(caps.hardyZ.limits.maxSamples, 20000);
  assert.equal(caps.primeCounting.limits.maxXMax, "1000000000");
  assert.equal(caps.primeCounting.limits.maxSamples, 2000);
});

test("THE BOUNDS: every out-of-range or wrong-kind request is refused before anything is recorded", async () => {
  const before = { runs: rows("riemann_runs"), research: rows("riemann_research_runs"), admissions: rows("riemann_admissions") };
  const domain = { kind: "zeta-domain", sigma: [0, 4], t: [-10, 10], width: 16, height: 16 };
  const cases = [
    [{ ...domain, sigma: [-1, 2] }, 422, "SPEC_INVALID", "sigma_range"],
    [{ ...domain, sigma: [0, 4.5] }, 422, "SPEC_INVALID", "sigma_range"],
    [{ ...domain, sigma: [2, 2] }, 422, "SPEC_INVALID", "sigma"],
    [{ ...domain, t: [-1001, 0] }, 422, "SPEC_INVALID", "t_range"],
    [{ ...domain, width: 15 }, 422, "SPEC_INVALID", "width"],
    [{ ...domain, width: 513, height: 16 }, 422, "SPEC_INVALID", "width"],
    [{ ...domain, height: 512.5 }, 422, "SPEC_INVALID", "height"],
    [{ ...domain, samples: 64 }, 400, "UNKNOWN_FIELD", null],
    [{ kind: "hardy-z", t: [-1, 20], samples: 64 }, 422, "SPEC_INVALID", "t_range"],
    [{ kind: "hardy-z", t: [0, 10000.5], samples: 64 }, 422, "SPEC_INVALID", "t_range"],
    [{ kind: "hardy-z", t: [20, 10], samples: 64 }, 422, "SPEC_INVALID", "t_range"],
    [{ kind: "hardy-z", t: [0, 20], samples: 63 }, 422, "SPEC_INVALID", "samples"],
    [{ kind: "hardy-z", t: [0, 20], samples: 20001 }, 422, "SPEC_INVALID", "samples"],
    [{ kind: "hardy-z", t: [0, 20], samples: 64, width: 16 }, 400, "UNKNOWN_FIELD", null],
    [{ kind: "prime-counting", xMax: "1000000001", samples: 32 }, 422, "SPEC_INVALID", "x_max"],
    [{ kind: "prime-counting", xMax: 1000000, samples: 32 }, 422, "SPEC_INVALID", "x_max"],
    [{ kind: "prime-counting", xMax: "99", samples: 32 }, 422, "SPEC_INVALID", "x_max"],
    [{ kind: "prime-counting", xMax: "1000000", samples: 31 }, 422, "SPEC_INVALID", "samples"],
    [{ kind: "prime-counting", xMax: "1000000", samples: 2001 }, 422, "SPEC_INVALID", "samples"],
    [{ kind: "prime-counting", xMax: "1000000", samples: 32, count: "5" }, 400, "UNKNOWN_FIELD", null],
    [{ kind: "zeta-zeros", count: "5", samples: 64 }, 400, "UNKNOWN_FIELD", null],
    [{ kind: "zeta-domain-v2", sigma: [0, 1] }, 422, "SPEC_INVALID", "kind"],
  ];
  for (const [body, status, code, reason] of cases) {
    const r = await call(computationsRoute.POST(post(body)));
    assert.equal(r.status, status, JSON.stringify(body));
    assert.equal(r.body.error.code, code, JSON.stringify(body));
    if (reason) assert.equal(r.body.error.details.reason, reason, JSON.stringify(body));
  }
  assert.deepEqual({ runs: rows("riemann_runs"), research: rows("riemann_research_runs"), admissions: rows("riemann_admissions") }, before, "a refused request records nothing");
});

test("zeta-domain through the worker: ζ(2) = π²/6, ζ(3), ζ at the first zero ≈ 0 within the stated error, the pole cell empty, and the layer served verified", async () => {
  const body = { kind: "zeta-domain", sigma: [0, 4], t: [0, FIRST_ZERO], width: 17, height: 16 };
  const key = `domain-${randomUUID()}`;
  const admitted = await call(computationsRoute.POST(post(body, key)));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  const run = admitted.body.run;
  assert.equal(run.computation, "zeta-domain");
  assert.equal(run.progressUnit, "grid-rows");
  assert.equal(run.totalBytes, "16");
  assert.equal(run.hypothesisId, null);
  assert.equal((await call(computationsRoute.POST(post(body, key)))).body.run.runId, run.runId, "the same key and request replay the run");
  assert.equal((await call(computationsRoute.POST(post({ ...body, width: 18 }, key)))).body.error.code, "IDEMPOTENCY_CONFLICT");
  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const view = (await call(runRoute.GET(new Request(`${BASE}/x`), params(run.runId)))).body.run;
  assert.equal(view.processedBytes, "16");

  const report = (await call(reportRoute.GET(new Request(`${BASE}/x`), params(run.runId)))).body.report;
  assert.equal(report.schema, "riemann-zeta-domain-report/v1");
  assert.equal(report.outcome, "completed");

  const layer = await layerOf(run.runId);
  assert.equal(layer.kind, "zeta-domain");
  assert.equal(layer.runId, run.runId);
  assert.equal(layer.width, 17);
  assert.equal(layer.height, 16);
  assert.deepEqual(layer.sigma, [0, 4]);
  assert.deepEqual(layer.t, [0, FIRST_ZERO]);
  assert.equal(layer.re.length, 17 * 16);
  assert.equal(layer.im.length, 17 * 16);
  assert.equal(layer.err.length, 17 * 16);
  // Row 0 is t = 0; column i is σ = 4i/16. s = 1 (column 4, row 0) is the pole.
  assert.equal(layer.poleIndex, 4);
  assert.equal(layer.re[4], null);
  assert.equal(layer.err[4], null);
  const cell = (row, col) => ({ re: layer.re[row * 17 + col], im: layer.im[row * 17 + col], err: layer.err[row * 17 + col] });
  const z2 = cell(0, 8);
  assert.ok(Math.abs(z2.re - Math.PI ** 2 / 6) <= z2.err + 1e-14, `ζ(2) ${z2.re} ± ${z2.err}`);
  assert.ok(Math.abs(z2.re - Math.PI ** 2 / 6) < 1e-12 && Math.abs(z2.im) < 1e-15);
  const z3 = cell(0, 12);
  assert.ok(Math.abs(z3.re - 1.2020569031595942) <= z3.err + 1e-14 && Math.abs(z3.re - 1.2020569031595942) < 1e-12, `ζ(3) ${z3.re}`);
  const zr = cell(15, 2);
  assert.ok(Math.hypot(zr.re, zr.im) <= zr.err + 1e-13, `|ζ(1/2 + i·14.1347…)| = ${Math.hypot(zr.re, zr.im)} with err ${zr.err}`);
  assert.ok(layer.err.every((e) => e === null || (typeof e === "number" && e >= 0)));

  const computed = (await call(atlasRoute.GET())).body;
  assert.equal(computed.domain.runId, run.runId);
  assert.deepEqual(computed.domain.sigma, [0, 4]);
  assert.equal(computed.domain.width, 17);
  assert.equal(computed.domain.height, 16);
  assert.equal(computed.domain.layerUrl, `/api/riemann/atlas/layers/${run.runId}`);
  assert.equal(computed.domain.maxError, Math.max(...layer.err.filter((e) => e !== null)));
  assert.equal(computed.primeCounts, null);

  // A layer request for something that is not a completed atlas computation.
  assert.equal((await call(layerRoute.GET(new Request(`${BASE}/x`), params("not-a-uuid", "runId")))).status, 400);
  assert.equal((await call(layerRoute.GET(new Request(`${BASE}/x`), params(randomUUID(), "runId")))).status, 404);
});

test("hardy-z through the worker brackets the first zero near 14.1347 and states the Riemann–von Mangoldt count", async () => {
  const run = await admitAndRun({ kind: "hardy-z", t: [10, 20], samples: 64 });
  assert.equal(run.progressUnit, "samples");
  const layer = await layerOf(run.runId);
  assert.equal(layer.kind, "hardy-z");
  assert.equal(layer.samples.length, 64);
  assert.equal(layer.samples[0].t, 10);
  assert.equal(layer.samples[63].t, 20);
  assert.ok(layer.samples.every((s) => typeof s.z === "number" && s.err >= 0 && s.method === "euler-maclaurin"));
  assert.equal(layer.zeros.length, 1, JSON.stringify(layer.zeros));
  const z = layer.zeros[0];
  assert.ok(z.lo <= z.t && z.t <= z.hi && z.separated);
  assert.ok(Math.abs(z.t - FIRST_ZERO) < 1e-9 && z.lo <= FIRST_ZERO + 1e-12 && z.hi >= FIRST_ZERO - 1e-12, JSON.stringify(z));
  const report = (await call(reportRoute.GET(new Request(`${BASE}/x`), params(run.runId)))).body.report;
  assert.equal(report.summary.expected.count, 1);
  assert.equal(report.summary.expected.shortfall, 0);
  const computed = (await call(atlasRoute.GET())).body;
  assert.equal(computed.hardyZ.runId, run.runId);
  assert.deepEqual(computed.hardyZ.t, [10, 20]);
  assert.equal(computed.hardyZ.samples, 64);
  assert.equal(computed.hardyZ.zeroCount, 1);
  // The Riemann–Siegel regime too: Z(t) at t ≥ 200 is sampled by Riemann–Siegel.
  const rs = await admitAndRun({ kind: "hardy-z", t: [0, 400], samples: 64 });
  const rsLayer = await layerOf(rs.runId);
  assert.equal(rsLayer.samples[0].t, 0);
  assert.ok(Math.abs(rsLayer.samples[0].z - -1.4603545088095868) < 1e-12, `Z(0) = ζ(1/2) = ${rsLayer.samples[0].z}`);
  assert.ok(rsLayer.samples.some((s) => s.method === "riemann-siegel") && rsLayer.samples.some((s) => s.method === "euler-maclaurin"));
});

test("prime-counting through the worker: π(10^6) = 78,498, li and R agree with their known values, and the Schoenfeld band contains the ψ enclosure for x ≥ 73.2", async () => {
  const run = await admitAndRun({ kind: "prime-counting", xMax: "1000000", samples: 40 });
  assert.equal(run.progressUnit, "points");
  const layer = await layerOf(run.runId);
  assert.equal(layer.kind, "prime-counting");
  assert.deepEqual(layer.rows.map((r) => r.x), logSpacedPoints(1000000, 40));
  const first = layer.rows[0];
  assert.equal(first.x, 2);
  assert.equal(first.pi, 1);
  assert.equal(first.bandLo, null);
  assert.equal(first.bandHi, null);
  const last = layer.rows[layer.rows.length - 1];
  assert.equal(last.x, 1000000);
  assert.equal(last.pi, 78498);
  assert.ok(Math.abs(last.li - 78627.54915946219) < 1e-6, `li(10^6) = ${last.li}`);
  assert.ok(Math.abs(last.r - 78527.3994291277) < 1e-6, `R(10^6) = ${last.r}`);
  assert.ok(Math.abs(logarithmicIntegral(2).value - 1.0451637801174928) < 1e-13);
  assert.ok(Math.abs(riemannR(100).value - 25.661633266924188) < 1e-9, `R(100) = ${riemannR(100).value}`);
  let inScope = 0;
  for (const r of layer.rows) {
    assert.ok(r.psiLo <= r.psiHi && r.psiHi - r.psiLo < 1e-6 * Math.max(1, r.psiHi), JSON.stringify(r));
    if (r.x >= 74) {
      inScope++;
      assert.ok(r.bandLo <= r.psiLo && r.psiHi <= r.bandHi, `band contains ψ at x=${r.x}: ${JSON.stringify(r)}`);
    } else assert.equal(r.bandLo, null);
  }
  assert.ok(inScope >= 20);
  // ψ(10^6) = 999,586.5974956329… (computed independently at 40 digits), inside the enclosure.
  assert.ok(last.psiLo <= 999586.5974956329 && last.psiHi >= 999586.5974956329, JSON.stringify(last));
  const report = (await call(reportRoute.GET(new Request(`${BASE}/x`), params(run.runId)))).body.report;
  assert.equal(report.summary.schoenfeld.violated, 0);
  assert.equal(report.summary.piAtXMax, 78498);
  const computed = (await call(atlasRoute.GET())).body;
  assert.equal(computed.primeCounting.runId, run.runId);
  assert.equal(computed.primeCounting.xMax, 1000000);
  assert.equal(computed.primeCounting.samples, layer.rows.length);

  const results = (await call(resultsRoute.GET(new Request(`${BASE}/api/riemann/results?limit=100`)))).body.items;
  const item = results.find((i) => i.runId === run.runId);
  assert.equal(item.kind, "computation");
  assert.equal(item.hypothesisResult, "not_applicable");
  assert.equal(item.executionState, "completed");
  assert.ok(item.headline.some((h) => h.label === "π(xMax)" && h.value === 78498), JSON.stringify(item.headline));
});

test("a completed zeta-zero computation's layer is its WHOLE verified zero list with its N(T) checks; /atlas/computed keeps serving the first 100", async () => {
  const run = await admitAndRun({ kind: "zeta-zeros", count: "120" });
  assert.equal(run.computation, "zeta-zeros");
  const layer = await layerOf(run.runId);
  assert.equal(layer.kind, "zeta-zeros");
  assert.equal(layer.runId, run.runId);
  assert.equal(layer.zeros.length, 120, "every zero, past the 100 the summary route serves");
  assert.deepEqual(layer.zeros.map((z) => z.index), Array.from({ length: 120 }, (_, i) => i + 1));
  assert.ok(Math.abs(layer.zeros[0].t - FIRST_ZERO) < 1e-9, `first zero ${layer.zeros[0].t}`);
  assert.ok(layer.zeros.every((z, i) => typeof z.uncertainty === "number" && z.uncertainty >= 0 && (i === 0 || z.t > layer.zeros[i - 1].t)));
  assert.ok(layer.zeros.every((z) => Object.keys(z).sort().join() === "index,t,uncertainty"), "exactly index, t and uncertainty");
  assert.ok(layer.countChecks.length >= 1, JSON.stringify(layer.countChecks));
  assert.ok(layer.countChecks.every((c) => typeof c.T === "number" && typeof c.formulaN === "number" && typeof c.foundN === "number" && typeof c.ok === "boolean"));
  const check100 = layer.countChecks.find((c) => c.T === 100);
  assert.deepEqual(check100, { T: 100, formulaN: 29, foundN: 29, ok: true }, "N(100) = 29");
  const computed = (await call(atlasRoute.GET())).body.zeros;
  assert.equal(computed.runId, run.runId);
  assert.equal(computed.count, 120);
  assert.equal(computed.items.length, 100, "the summary still serves the first 100");
  assert.deepEqual(computed.items, layer.zeros.slice(0, 100), "the same values, to the last bit");
  assert.deepEqual(computed.countChecks, layer.countChecks, "one reading of the checks");
  // An atlas computation that is not a zero run keeps its own layer; an unknown run is still 404.
  assert.equal((await call(layerRoute.GET(new Request(`${BASE}/x`), params(randomUUID(), "runId")))).status, 404);
});

test("a stored atlas report that no longer verifies is not served: the layer is 409 and /atlas/computed skips it", async () => {
  const run = await admitAndRun({ kind: "hardy-z", t: [20, 30], samples: 64 });
  const before = (await call(atlasRoute.GET())).body.hardyZ;
  assert.equal(before.runId, run.runId);
  const artifact = store.getArtifact(store.getResearchReport(run.runId).artifactId);
  const file = storage.resolveLocator(artifact.locator);
  const original = readFileSync(file);
  chmodSync(file, 0o600);
  try {
    const tampered = JSON.parse(original.toString("utf8"));
    tampered.summary.zerosFound += 1;
    writeFileSync(file, JSON.stringify(tampered));
    const r = await call(layerRoute.GET(new Request(`${BASE}/x`), params(run.runId, "runId")));
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "SOURCE_CHANGED");
    const after = (await call(atlasRoute.GET())).body.hardyZ;
    assert.notEqual(after?.runId, run.runId, "the unverifiable run is skipped");
  } finally {
    writeFileSync(file, original);
    chmodSync(file, 0o400);
  }
  assert.equal((await layerOf(run.runId)).zeros.length >= 1, true, "restored bytes verify again");
});

test("the provider's own structural checks: a report that over-states its summary fails verification", () => {
  const config = { schema: "riemann-computation-config/v1", provider: "x", budget: { profileId: "baseline-cpu/v1" }, kind: "hardy-z", t: [10, 20], samples: 64 };
  const records = Array.from({ length: 64 }, (_, i) => ({ schema: "riemann-hardy-z-sample/v1", index: i, t: i === 63 ? 20 : 10 + (10 * i) / 63, z: 1, err: 0.1, method: "euler-maclaurin" }));
  const report = { descriptor: { schema: "riemann-hardy-z-job/v1", t: [10, 20], samples: 64 }, outcome: "completed", summary: { samples: 64, zerosFound: 0, unseparated: 0 }, zeros: [] };
  assert.equal(atlas.atlasReportProblem(config, report, records), null);
  assert.equal(atlas.atlasReportProblem(config, { ...report, summary: { ...report.summary, zerosFound: 1 } }, records), "summary");
  assert.equal(atlas.atlasReportProblem(config, report, records.slice(1)), "record_count");
  assert.equal(atlas.atlasReportProblem(config, { ...report, zeros: [{ index: 0, lo: 9, hi: 11, t: 10, separated: true }], summary: { ...report.summary, zerosFound: 1 } }, records), "hardy_zeros");
});
