/**
 * P03-T04..T07 — statistics, research transforms, matched arms and a tiny END-TO-END real comparison.
 *
 * The end-to-end test asserts STRUCTURAL HONESTY only (counts, recompute equality, verified restoration, byte
 * ledger, provenance). It deliberately asserts no relation between arms' sizes or speeds: this proves the instrument,
 * not a codec.
 */
import assert from "node:assert/strict";
import process from "node:process";
import test from "node:test";

import {
  RESEARCH_TRANSFORM_IDS,
  createArm,
  collectHostFacts,
  collectProviderIdentity,
  geometricMean,
  median,
  nearestRank,
  pairedBootstrap,
  parseArmId,
  parseTrialsNdjson,
  recomputeReport,
  researchTransform,
  round6,
  runBenchmark,
  trialsNdjson,
  verifyArtifact,
  verifyReport,
} from "../lib/riemann/benchmarks/index.ts";
import { PRODUCTION_CODEC_IDS } from "../lib/riemann/contracts.ts";
import { SplitAccessLedger, buildSyntheticDataset, generateFixture, manifestSha256 } from "../lib/riemann/datasets/index.ts";
import { canonicalizeJcs } from "../lib/riemann/jcs.ts";

const RULE = { schema: "riemann-split-rule/v1", seed: "bench-split", permille: { train: 600, development: 200, held_out: 200 } };
const CHUNK = 4096;

function dataset() {
  return buildSyntheticDataset({
    datasetId: "p03/bench-e2e",
    seed: "bench-e2e",
    splitRule: RULE,
    families: [
      { generatorId: "structured-text", files: 3, length: 9000 },
      { generatorId: "random-bytes", files: 3, length: 7000 },
      { generatorId: "float-specials-f32le", files: 3, length: 6000 },
    ],
  });
}

function config(ds, arms, extra = {}) {
  const splits = ["train", "development", "held_out"];
  return {
    runLabel: "e2e-test",
    manifest: ds.manifest,
    files: ds.files,
    splits,
    purpose: "qualification",
    ledger: new SplitAccessLedger(manifestSha256(ds.manifest)),
    arms,
    baselineArmId: arms[0].descriptor.armId,
    repetitions: 2,
    warmup: 1,
    seed: "bench-order",
    chunkRawBytes: CHUNK,
    contention: "idle",
    provider: collectProviderIdentity("739835c1"),
    host: collectHostFacts(),
    budget: { maxWallNs: null, maxOutputBytes: null, trialTimeoutNs: null },
    bootstrapIterations: 200,
    ...extra,
  };
}

test("stats: median, nearest-rank p95, geometric mean, rounding", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(nearestRank(Array.from({ length: 100 }, (_, i) => i + 1), 0.95), 95);
  assert.equal(nearestRank(Array.from({ length: 10 }, (_, i) => i + 1), 0.95), 10);
  assert.equal(nearestRank([7], 0.95), 7);
  assert.ok(Math.abs(geometricMean([1, 4]) - 2) < 1e-12);
  assert.equal(round6(1.23456789), 1.234568);
  assert.equal(round6(-1.0000005), -1.000001);
  assert.throws(() => median([]));
  assert.throws(() => geometricMean([1, 0]));
});

test("stats: the paired bootstrap is seeded, order-independent and resamples groups", () => {
  const obs = Array.from({ length: 12 }, (_, i) => ({ group: `g${i % 6}`, ratio: 0.5 + (i * 37 % 11) / 10 }));
  const a = pairedBootstrap(obs, "s1", 500);
  const b = pairedBootstrap([...obs].reverse(), "s1", 500);
  assert.deepEqual(a, b);
  assert.equal(a.groups, 6);
  assert.ok(a.low <= a.estimate && a.estimate <= a.high);
  const c = pairedBootstrap(obs, "s2", 500);
  assert.equal(c.estimate, a.estimate);
  const flat = pairedBootstrap([{ group: "a", ratio: 2 }, { group: "b", ratio: 2 }], "s", 100);
  assert.deepEqual([flat.estimate, flat.low, flat.high], [2, 2, 2]);
});

test("research transforms: exact inverses on every tail length and float special pattern; outside v1 ids", () => {
  assert.ok(RESEARCH_TRANSFORM_IDS.length >= 7);
  const inputs = [
    ...Array.from({ length: 18 }, (_, n) => generateFixture("random-bytes", 1, `t${n}`, n).bytes),
    generateFixture("float-specials-f64le", 1, "f", 1001).bytes,
    generateFixture("float-specials-f32le", 1, "f", 999).bytes,
    generateFixture("monotone-u32le", 1, "m", 4099).bytes,
  ];
  for (const id of RESEARCH_TRANSFORM_IDS) {
    assert.ok(id.startsWith("research:"));
    assert.ok(!PRODUCTION_CODEC_IDS.includes(id));
    const t = researchTransform(id);
    let changedSomething = false;
    for (const x of inputs) {
      const before = x.slice();
      const y = t.forward(x);
      assert.deepEqual(x, before, `${id} forward leaves its input intact`);
      // Length-preserving transforms stay so; side information (adapter mode/offsets, modular maps, the selector's
      // header) is bounded and lives inside the transformed bytes, where it is counted.
      if (/^research:(byte_shuffle|delta_mod|xor_prev)\.|^research:samples\.v1\/[a-z0-9]+\/none\//.test(id)) assert.equal(y.length, x.length, `${id} preserves length`);
      else assert.ok(y.length >= x.length && y.length <= x.length + 128 + Math.ceil(x.length / 100), `${id} output is bounded (${y.length} for ${x.length})`);
      assert.deepEqual(t.inverse(y), x, `${id} inverts length ${x.length}`);
      if (y.some((v, i) => v !== x[i])) changedSomething = true;
    }
    assert.ok(changedSomething, `${id} is not the identity`);
  }
  assert.equal(parseArmId("zstd/v1@2"), null, "only the preregistered Zstd levels are arms");
  assert.equal(parseArmId("research:nope+zstd/v1@3"), null);
  assert.equal(parseArmId("lz4/v1"), null);
  const research = createArm("research:byte_shuffle.v1/w4+zstd/v1@3", { chunkRawBytes: CHUNK });
  assert.equal(research.descriptor.lane, "research");
  assert.equal(research.descriptor.artifactFormat, "zre-research-transform-v1");
});

test("research arm: the envelope is a complete, counted, independently verifiable artifact", async () => {
  const arm = createArm("research:xor_prev.v1/u32+zstd/v1@3", { chunkRawBytes: CHUNK });
  const input = generateFixture("smooth-f32le", 1, "r", 10001).bytes;
  const ctx = { now: () => process.hrtime.bigint() };
  const enc = await arm.encode(input, ctx);
  assert.equal(enc.reportedBytes, enc.artifact.length);
  const v = await verifyArtifact("zre-research-transform-v1", enc.artifact, BigInt(1) << BigInt(32));
  assert.deepEqual(v.restored, input);
  assert.equal(v.payloadBytes + v.framingBytes, enc.artifact.length);
  assert.equal(v.framingBytes, v.envelopeBytes + 288 + v.manifestBytes + 96 * v.chunkCount);
  assert.deepEqual((await arm.decode(enc.artifact, ctx)).restored, input);
  await assert.rejects(verifyArtifact("zre-v1", enc.artifact, BigInt(1) << BigInt(32)), "a research envelope is not a v1 container");
});

test("end to end: raw vs zstd on three families — counts, recompute equality, verified restoration, provenance", async () => {
  const ds = dataset();
  const arms = ["raw/v1", "zstd/v1@1", "zstd/v1@3", "zstd/v1@9"].map((id) => createArm(id, { chunkRawBytes: CHUNK }));
  const { trials, report } = await runBenchmark(config(ds, arms));

  const files = ds.manifest.entries.length;
  const planned = files * arms.length * (1 + 2);
  assert.equal(report.plan.plannedTrials, planned);
  assert.equal(trials.length, planned);
  assert.equal(report.trialCount, planned);
  assert.deepEqual(report.plan.fileIds, ds.manifest.entries.map((e) => e.fileId));
  assert.equal(report.derived.fileIds.length, files);
  assert.deepEqual(report.derived.outcomes, { ok: planned, failed: 0, timeout: 0, cancelled: 0 });

  // Recompute equality, from the embedded trials and from the NDJSON round trip.
  const check = verifyReport(report, { manifest: ds.manifest, ndjson: trialsNdjson(trials) });
  assert.deepEqual(check.problems, []);
  const reparsed = parseTrialsNdjson(new TextDecoder().decode(trialsNdjson(trials)));
  assert.deepEqual(canonicalizeJcs(recomputeReport(reparsed, report.recipe)), canonicalizeJcs(report.derived));

  for (const t of trials) {
    assert.equal(t.outcome, "ok");
    assert.equal(t.restorationVerified, true);
    assert.equal(t.independentVerification, "passed");
    assert.equal(BigInt(t.outputBytes), BigInt(t.payloadBytes) + BigInt(t.framingBytes), "complete artifact = payload + framing");
    assert.equal(t.reportedBytes, t.outputBytes);
    assert.equal(BigInt(t.totalNs), BigInt(t.encodeNs) + BigInt(t.decodeNs));
    if (t.armId === "raw/v1") assert.equal(t.payloadBytes, t.inputBytes, "RAW stores exactly the input bytes");
    if (t.family === "random") assert.equal(BigInt(t.outputBytes), BigInt(t.inputBytes) + BigInt(t.framingBytes), "incompressible input shows its full framing overhead");
    // T06 provenance on every trial.
    assert.equal(t.provider.node, process.version);
    assert.equal(t.provider.implementationCommit, "739835c1");
    assert.equal(t.provider.containerFormat, "ZRE 1.0");
    assert.equal(t.contention, "idle");
    assert.ok(t.host.logicalCores > 0 && /^[1-9][0-9]*$/.test(t.host.totalMemoryBytes));
    assert.match(t.timingScope, /^codec-in-memory\/v1/);
  }
  // Paired randomized order: each (file, phase, repetition) block is a permutation of the arms.
  const blocks = new Map();
  for (const t of trials) {
    const k = `${t.fileId}|${t.phase}|${t.repetition}`;
    if (!blocks.has(k)) blocks.set(k, []);
    blocks.get(k).push(t);
  }
  for (const b of blocks.values()) {
    assert.deepEqual(b.map((t) => t.blockOrder), [0, 1, 2, 3]);
    assert.deepEqual(new Set(b.map((t) => t.armId)).size, 4);
  }
  // Every arm complete, ranked and paired against the baseline; families reported; no performance claim.
  for (const a of report.derived.arms) {
    assert.equal(a.complete, true);
    assert.equal(a.perFile.length, files);
    assert.deepEqual(a.perFamily.map((f) => f.family), ["float-special", "random", "text"]);
    assert.equal(a.timing.tailReliable, false, "six timed samples per file cannot give a reliable tail");
  }
  assert.equal(report.derived.ranking.bySize.length, 4);
  assert.deepEqual(report.derived.paired.map((p) => p.status), ["computed", "computed", "computed"]);
  assert.equal(report.claims.performance, "none");
  assert.ok(report.unavailableBaselines.some((b) => b.armId === "lz4-frame" && b.status === "not_run"));
  assert.ok(report.limitations.some((l) => l.includes("exploratory protocol minimum")));
  assert.equal(report.dataset.heldOut.grantedHeldOutAccesses, 1);
});

test("end to end: a research transform arm runs under the same matched conditions", async () => {
  const ds = buildSyntheticDataset({
    datasetId: "p03/bench-research", seed: "r", splitRule: RULE,
    families: [{ generatorId: "monotone-u32le", files: 3, length: 9000 }],
  });
  const arms = ["zstd/v1@3", "research:delta_mod.v1/u32le+zstd/v1@3"].map((id) => createArm(id, { chunkRawBytes: CHUNK }));
  const { report } = await runBenchmark(config(ds, arms, { repetitions: 1, warmup: 0 }));
  assert.deepEqual(verifyReport(report, { manifest: ds.manifest }).problems, []);
  const research = report.trials.filter((t) => t.armId.startsWith("research:"));
  assert.equal(research.length, 3);
  for (const t of research) {
    assert.equal(t.outcome, "ok");
    assert.deepEqual(t.stages.map((s) => `${s.side}:${s.stage}`), ["encode:transform", "encode:container", "decode:container", "decode:inverse_transform"]);
    for (const s of t.stages) assert.ok(BigInt(s.durationNs) <= BigInt(s.side === "encode" ? t.encodeNs : t.decodeNs));
  }
});
