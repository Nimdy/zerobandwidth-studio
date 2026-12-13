/**
 * P03-T08 — instrument qualification. Each test injects ONE known defect into an otherwise honest arm or report and
 * proves the harness catches it. This is instrumentation qualification, not a speedup claim.
 *
 *  (a) injected decode error (one wrong byte)            -> trial failed restoration_mismatch, arm not ranked
 *  (b) missing overhead (payload-only size claim)         -> size_invariant; payload-only artifact -> independent_verification
 *  (c) excluded preprocessing (transform outside window)  -> timing_boundary; undeclared transform stage -> refused
 *  (d) selected-subset report                             -> recompute_mismatch / manifest_scope / build refusal
 * plus clock and byte-count sanity: a deliberately slowed arm, a backwards clock, the known RAW framing size,
 * budget truncation and cancellation that stay visible, drift and held-out refusal before any trial.
 */
import assert from "node:assert/strict";
import process from "node:process";
import test from "node:test";

import {
  ReportIntegrityError,
  buildReport,
  createArm,
  collectHostFacts,
  collectProviderIdentity,
  recomputeReport,
  runBenchmark,
  trialsSha256,
  verifyReport,
} from "../lib/riemann/benchmarks/index.ts";
import { decodeZre } from "../lib/riemann/container/index.ts";
import { RiemannContractError } from "../lib/riemann/contracts.ts";
import { SplitAccessLedger, buildSyntheticDataset, manifestSha256 } from "../lib/riemann/datasets/index.ts";

const RULE = { schema: "riemann-split-rule/v1", seed: "instr-split", permille: { train: 600, development: 200, held_out: 200 } };
const CHUNK = 2048;

function dataset() {
  return buildSyntheticDataset({
    datasetId: "p03/instrument",
    seed: "instr",
    splitRule: RULE,
    families: [
      { generatorId: "structured-text", files: 3, length: 5000 },
      { generatorId: "random-bytes", files: 3, length: 3000 },
    ],
  });
}

function config(ds, arms, extra = {}) {
  return {
    runLabel: "instrument",
    manifest: ds.manifest,
    files: ds.files,
    splits: ["train", "development", "held_out"],
    purpose: "qualification",
    ledger: new SplitAccessLedger(manifestSha256(ds.manifest)),
    arms,
    baselineArmId: arms[0].descriptor.armId,
    repetitions: 2,
    warmup: 1,
    seed: "instr-order",
    chunkRawBytes: CHUNK,
    contention: "idle",
    provider: collectProviderIdentity(null),
    host: collectHostFacts(),
    budget: { maxWallNs: null, maxOutputBytes: null, trialTimeoutNs: null },
    bootstrapIterations: 100,
    ...extra,
  };
}

const honest = (id) => createArm(id, { chunkRawBytes: CHUNK });
/** Same descriptor under a distinguishable id, with overridden behaviour. */
function wrap(id, newId, overrides) {
  const inner = honest(id);
  return { descriptor: { ...inner.descriptor, armId: newId }, encode: inner.encode, decode: inner.decode, ...overrides(inner) };
}

function armTrials(report, armId) {
  return report.trials.filter((t) => t.armId === armId);
}

test("(a) an injected decode error fails every trial of that arm, which is then not ranked", async () => {
  const ds = dataset();
  const broken = wrap("zstd/v1@3", "zstd/v1@3-broken-decode", (inner) => ({
    async decode(artifact, ctx) {
      const r = await inner.decode(artifact, ctx);
      const restored = r.restored.slice();
      if (restored.length > 0) restored[restored.length >> 1] ^= 0x01;
      return { ...r, restored };
    },
  }));
  const { report } = await runBenchmark(config(ds, [honest("raw/v1"), broken]));
  const ts = armTrials(report, "zstd/v1@3-broken-decode");
  assert.equal(ts.length, ds.manifest.entries.length * 3);
  for (const t of ts) {
    assert.equal(t.outcome, "failed");
    assert.equal(t.reason.code, "restoration_mismatch");
    assert.equal(t.restorationVerified, false);
  }
  const arm = report.derived.arms.find((a) => a.armId === "zstd/v1@3-broken-decode");
  assert.equal(arm.complete, false);
  assert.equal(arm.totals, null);
  assert.equal(arm.timing, null);
  assert.deepEqual(report.derived.ranking.bySize, ["raw/v1"]);
  assert.deepEqual(report.derived.ranking.notRanked, [{ armId: "zstd/v1@3-broken-decode", reasons: ["failed:restoration_mismatch"] }]);
  assert.equal(report.derived.paired[0].status, "not_computed");
  assert.equal(report.derived.paired[0].reason, "arm_incomplete");
  assert.equal(report.derived.outcomes.failed, ts.length, "failed trials stay in the counts");
  assert.deepEqual(verifyReport(report, { manifest: ds.manifest }).problems, [], "an honest report of a failure verifies");
});

test("(b) missing overhead: a payload-only size claim and a payload-only artifact are both caught", async () => {
  const ds = dataset();
  const underReports = wrap("zstd/v1@3", "zstd/v1@3-payload-claim", (inner) => ({
    async encode(input, ctx) {
      const r = await inner.encode(input, ctx);
      const v = await decodeZre([r.artifact]);
      return { ...r, reportedBytes: Number(v.storedPayloadBytes) };
    },
  }));
  // Keeps framing/metadata in hidden state and hands over only the stored payloads.
  const hidden = new Map();
  const payloadOnly = wrap("raw/v1", "raw/v1-payload-only", (inner) => ({
    async encode(input, ctx) {
      const r = await inner.encode(input, ctx);
      const payload = input.slice();
      hidden.set(payload.length + ":" + payload.slice(0, 32).join(","), r.artifact);
      return { ...r, artifact: payload, reportedBytes: payload.length };
    },
    async decode(artifact, ctx) {
      return inner.decode(hidden.get(artifact.length + ":" + artifact.slice(0, 32).join(",")), ctx);
    },
  }));
  const { report } = await runBenchmark(config(ds, [honest("raw/v1"), underReports, payloadOnly]));
  for (const t of armTrials(report, "zstd/v1@3-payload-claim")) {
    assert.equal(t.outcome, "failed");
    assert.equal(t.reason.code, "size_invariant");
    assert.ok(BigInt(t.reportedBytes) < BigInt(t.outputBytes), "the recorded size is the real artifact, not the claim");
  }
  for (const t of armTrials(report, "raw/v1-payload-only")) {
    assert.equal(t.outcome, "failed");
    assert.equal(t.reason.code, "independent_verification", "its own decode passed; the trusted decoder refused the artifact");
    assert.equal(t.restorationVerified, true);
    assert.equal(t.independentVerification, "failed");
  }
  assert.deepEqual(report.derived.ranking.bySize, ["raw/v1"]);
  // A forged ok trial with a shrunken size cannot pass the report's ledger check either.
  const forged = structuredClone(report);
  const ok = forged.trials.find((t) => t.outcome === "ok" && t.phase === "timed");
  ok.outputBytes = ok.payloadBytes;
  ok.reportedBytes = ok.payloadBytes;
  forged.trialsSha256 = trialsSha256(forged.trials);
  const v = verifyReport(forged);
  assert.ok(v.problems.some((p) => p.code === "byte_ledger" && p.detail.includes(`trial ${ok.trialIndex}`)));
  assert.ok(v.problems.some((p) => p.code === "recompute_mismatch"));
});

test("(c) excluded preprocessing: a transform timed outside the window or not timed at all is caught", async () => {
  const ds = dataset();
  const id = "research:byte_shuffle.v1/w4+zstd/v1@3";
  // Precomputes its transform (with honest stamps) BEFORE the runner's encode window opens, then reuses it.
  const prepared = new Map();
  const outside = wrap(id, "precomputed-transform", (inner) => ({
    async encode(input, ctx) {
      const key = input.length + ":" + input.slice(0, 64).join(",");
      const p = prepared.get(key);
      const r = await inner.encode(input, ctx);
      const stages = r.stages.map((s) => (s.stage === "transform" && p ? p : s));
      return { ...r, stages };
    },
  }));
  const clock = () => process.hrtime.bigint();
  for (const bytes of ds.files.values()) {
    const s = clock();
    // The preprocessing happens here, outside any trial window.
    void bytes.slice();
    prepared.set(bytes.length + ":" + bytes.slice(0, 64).join(","), { stage: "transform", startNs: s, endNs: clock() });
  }
  // Hides the transform entirely: reports only the container stage.
  const hidesStage = wrap(id, "untimed-transform", (inner) => ({
    async encode(input, ctx) {
      const r = await inner.encode(input, ctx);
      return { ...r, stages: r.stages.filter((s) => s.stage !== "transform") };
    },
  }));
  const { report } = await runBenchmark(config(ds, [honest("zstd/v1@3"), outside, hidesStage]));
  for (const t of armTrials(report, "precomputed-transform")) {
    assert.equal(t.outcome, "failed");
    assert.equal(t.reason.code, "timing_boundary");
    assert.match(t.reason.detail, /transform lies outside the timed window/);
  }
  for (const t of armTrials(report, "untimed-transform")) {
    assert.equal(t.reason.code, "timing_boundary");
    assert.match(t.reason.detail, /declared stage transform was not timed/);
  }
  assert.deepEqual(report.derived.ranking.bySize, ["zstd/v1@3"]);
  // An arm that declares a transform but no timed transform stage is refused before any trial.
  const undeclared = wrap(id, "transform-not-declared", () => ({}));
  undeclared.descriptor = { ...undeclared.descriptor, encodeStages: ["container"] };
  await assert.rejects(runBenchmark(config(ds, [honest("zstd/v1@3"), undeclared])), (e) => e instanceof RiemannContractError && e.details.reason === "arm_stages");
});

test("(d) a selected-subset report is caught by recompute, by manifest scope and at build time", async () => {
  const ds = dataset();
  const { trials, report } = await runBenchmark(config(ds, [honest("raw/v1"), honest("zstd/v1@3")]));
  assert.deepEqual(verifyReport(report, { manifest: ds.manifest }).problems, []);
  const favourable = new Set(ds.manifest.entries.filter((e) => e.family === "text").map((e) => e.fileId));

  // 1. Headline numbers computed from a favourable subset while all trials are embedded.
  const cherry = structuredClone(report);
  cherry.derived = recomputeReport(trials.filter((t) => favourable.has(t.fileId)), report.recipe);
  const v1 = verifyReport(cherry, { manifest: ds.manifest });
  assert.equal(v1.ok, false);
  assert.ok(v1.problems.some((p) => p.code === "recompute_mismatch"), JSON.stringify(v1.problems));

  // 2. A self-consistent subset report (trials, counts, digest and plan all trimmed) still drops manifest files.
  const subset = structuredClone(report);
  subset.trials = subset.trials.filter((t) => favourable.has(t.fileId));
  subset.trialCount = subset.trials.length;
  subset.trialsSha256 = trialsSha256(subset.trials);
  subset.plan.fileIds = subset.plan.fileIds.filter((f) => favourable.has(f));
  subset.plan.plannedTrials = subset.trials.length;
  subset.derived = recomputeReport(subset.trials, subset.recipe);
  assert.deepEqual(verifyReport(subset).problems, [], "internally consistent on its own");
  const v2 = verifyReport(subset, { manifest: ds.manifest });
  assert.equal(v2.ok, false);
  const scope = v2.problems.find((p) => p.code === "manifest_scope");
  assert.ok(scope && scope.detail.includes("random/random-bytes-000"), JSON.stringify(v2.problems));

  // 3. buildReport refuses a trial list that does not cover the plan.
  const { schema: _s, trialCount: _c, trialsSha256: _h, derived: _d, unavailableBaselines: _u, claims: _cl, ...input } = report;
  assert.throws(() => buildReport({ ...input, trials: trials.filter((t) => favourable.has(t.fileId)) }), (e) => e instanceof ReportIntegrityError && e.reason === "plan_coverage");

  // 4. Silently dropping one failed trial is a count/coverage failure.
  const dropped = structuredClone(report);
  dropped.trials.pop();
  assert.ok(verifyReport(dropped).problems.some((p) => p.code === "count_mismatch"));
});

test("sanity: a deliberately slowed arm is measured slower by at least its injected delay", async () => {
  const ds = buildSyntheticDataset({ datasetId: "p03/slow", seed: "slow", splitRule: RULE, families: [{ generatorId: "zeros", files: 3, length: 1000 }] });
  const delayNs = BigInt(3000000);
  const slowed = wrap("raw/v1", "raw/v1-slowed", (inner) => ({
    async encode(input, ctx) {
      const r = await inner.encode(input, ctx);
      const until = process.hrtime.bigint() + delayNs;
      while (process.hrtime.bigint() < until) { /* busy wait: a known, synchronous delay */ }
      return r;
    },
  }));
  const { report } = await runBenchmark(config(ds, [honest("raw/v1"), slowed], { repetitions: 1, warmup: 0 }));
  for (const t of armTrials(report, "raw/v1-slowed")) {
    assert.equal(t.outcome, "ok");
    assert.ok(BigInt(t.encodeNs) >= delayNs, `encodeNs ${t.encodeNs} includes the ${delayNs} ns delay`);
  }
});

test("sanity: known RAW framing size, a backwards clock, and an arm that mutates its input", async () => {
  const ds = dataset();
  const { report } = await runBenchmark(config(ds, [honest("raw/v1")], { repetitions: 1, warmup: 0 }));
  for (const t of report.trials) {
    const n = Number(t.inputBytes);
    const k = Math.ceil(n / CHUNK);
    const framing = Number(t.framingBytes);
    // 288 + M + 96 K with M the manifest; M is the only unknown, and it is the same for every input of equal length class.
    assert.equal(Number(t.outputBytes), n + framing);
    assert.ok(framing > 288 + 96 * k && framing < 288 + 96 * k + 400, `framing ${framing} = 288 + manifest + 96*${k}`);
  }
  let calls = 0;
  const backwards = () => { calls++; return BigInt(1000000000000 - calls * 1000); };
  const bad = await runBenchmark(config(ds, [honest("raw/v1")], { repetitions: 1, warmup: 0, clock: backwards }));
  assert.equal(bad.trials[0].reason.code, "clock_nonmonotonic");
  const mutator = wrap("raw/v1", "raw/v1-mutates", (inner) => ({
    async encode(input, ctx) { const r = await inner.encode(input, ctx); input[0] ^= 0xff; return r; },
  }));
  const m = await runBenchmark(config(ds, [honest("raw/v1"), mutator], { repetitions: 1, warmup: 0 }));
  for (const t of armTrials(m.report, "raw/v1-mutates")) assert.equal(t.reason.code, "input_mutated");
  for (const t of armTrials(m.report, "raw/v1")) assert.equal(t.outcome, "ok", "the honest arm got its own pristine copy");
});

test("budgets, cancellation and per-trial timeouts leave every planned cell visible", async () => {
  const ds = dataset();
  const arms = () => [honest("raw/v1"), honest("zstd/v1@1")];
  const planned = ds.manifest.entries.length * 2 * 3;

  const byBytes = await runBenchmark(config(ds, arms(), { budget: { maxWallNs: null, maxOutputBytes: BigInt(9000), trialTimeoutNs: null } }));
  assert.equal(byBytes.trials.length, planned);
  assert.equal(byBytes.report.truncated, true);
  assert.equal(byBytes.report.truncation.code, "budget_output_bytes");
  const cancelled = byBytes.trials.filter((t) => t.outcome === "cancelled");
  assert.ok(cancelled.length > 0 && cancelled.every((t) => t.reason.code === "budget_output_bytes" && t.outputBytes === null));
  assert.equal(byBytes.report.derived.outcomes.cancelled, cancelled.length);
  assert.deepEqual(byBytes.report.derived.ranking.bySize, [], "no aggregate from the trials that happened to finish");
  assert.deepEqual(verifyReport(byBytes.report, { manifest: ds.manifest }).problems, []);

  const ac = new AbortController();
  ac.abort();
  const stopped = await runBenchmark(config(ds, arms(), { signal: ac.signal }));
  assert.equal(stopped.trials.length, planned);
  assert.ok(stopped.trials.every((t) => t.outcome === "cancelled" && t.reason.code === "cancel_requested"));

  const slowLimit = await runBenchmark(config(ds, arms(), { repetitions: 1, warmup: 0, budget: { maxWallNs: null, maxOutputBytes: null, trialTimeoutNs: BigInt(1) } }));
  assert.ok(slowLimit.trials.every((t) => t.outcome === "timeout" && t.reason.code === "trial_time_limit" && t.restorationVerified));
  assert.ok(slowLimit.report.derived.arms.every((a) => !a.complete));
});

test("refusals before any trial: drift, held-out tuning, unmatched arms", async () => {
  const ds = dataset();
  const target = ds.manifest.entries[2].fileId;
  const tampered = new Map(ds.files);
  const b = tampered.get(target).slice();
  b[0] ^= 0x80;
  tampered.set(target, b);
  await assert.rejects(runBenchmark(config({ ...ds, files: tampered }, [honest("raw/v1")])),
    (e) => e instanceof RiemannContractError && e.code === "SOURCE_CHANGED" && e.details.fileId === target);

  const ledger = new SplitAccessLedger(manifestSha256(ds.manifest));
  await assert.rejects(runBenchmark(config(ds, [honest("raw/v1")], { splits: ["held_out"], purpose: "tuning", ledger })),
    (e) => e.details.reason === "held_out_refused");
  assert.equal(ledger.summary().refusedHeldOutRequests, 1, "the refused request is itself recorded");

  const other = createArm("zstd/v1@3", { chunkRawBytes: CHUNK * 2 });
  await assert.rejects(runBenchmark(config(ds, [honest("raw/v1"), other])), (e) => e.details.reason === "unmatched_arm");
});
