/**
 * P07-T05/T06 — budgeted adaptive selection, the H-CMP-2 v1 decision statistic, its frozen record and its lane.
 *
 * The selection proofs are behavioural: the budget object refuses any read past its bound, a selector that asks for
 * one byte more than its budget is refused, the choice for a file larger than the window is unchanged when every byte
 * past the window changes, and the selection runs as its own timed stage inside the encode window.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  ADAPTIVE_HEADER_BYTES,
  ADAPTIVE_PCM_V1,
  H_CMP_2_ARMS,
  H_CMP_2_RULE,
  SelectionBudget,
  SelectionBudgetError,
  adaptiveChoice,
  adaptiveTransform,
  chooseWithinBudget,
  collectHostFacts,
  collectProviderIdentity,
  createArm,
  evaluateHCmp2,
  parseArmId,
  runBenchmark,
  selectPcm,
} from "../lib/riemann/benchmarks/index.ts";
import { SplitAccessLedger, buildSyntheticDataset, generateFixture, manifestSha256 } from "../lib/riemann/datasets/index.ts";
import { experimentLanes, laneHarness } from "../lib/riemann/experiment-lanes.ts";
import { HYPOTHESES, hypothesis } from "../lib/riemann/research/hypotheses.ts";

const WINDOW = ADAPTIVE_PCM_V1.windowBytes;

test("selection budget: reads inside the budget are counted; any read past it is refused", () => {
  const input = new Uint8Array(1000);
  const b = new SelectionBudget(input, 100);
  assert.equal(b.read(0, 60).length, 60);
  assert.equal(b.consumed, 60);
  assert.throws(() => b.read(0, 41), SelectionBudgetError, "cumulative reads are bounded");
  assert.throws(() => new SelectionBudget(input, 100).read(50, 51), SelectionBudgetError, "a read ending past the budget");
  assert.throws(() => new SelectionBudget(input, 100).read(0, 101), (e) => e.reason === "selection_budget_exceeded");
  assert.throws(() => new SelectionBudget(new Uint8Array(10), 100).read(0, 11), SelectionBudgetError, "a read past the file");
});

test("selection: a selector that asks for one byte more than its budget is refused; the frozen one stays inside it", () => {
  const wav = generateFixture("pcm-wav-s16-stereo", 1, "big", 3 * WINDOW + 101).bytes;
  assert.throws(() => chooseWithinBudget(new SelectionBudget(wav, WINDOW), WINDOW + 1), SelectionBudgetError);
  const sel = selectPcm(wav);
  assert.equal(sel.sampledBytes, WINDOW, "exactly one window is read");
  assert.equal(sel.basis, "wav-samples");
  assert.equal(sel.estimates.length, ADAPTIVE_PCM_V1.candidates.length);
  const small = generateFixture("pcm-wav-s16-stereo", 1, "small", 5001).bytes;
  assert.equal(selectPcm(small).sampledBytes, 5001, "a file shorter than the window is read once, whole");
});

test("selection uses only the window: changing every byte past it changes neither the choice nor the estimates", () => {
  const rng = (s) => generateFixture("random-bytes", 1, s, 2 * WINDOW).bytes;
  for (const seed of ["a", "b"]) {
    const wav = generateFixture("pcm-wav-s16-stereo", 1, seed, 3 * WINDOW).bytes;
    const changed = wav.slice();
    changed.set(rng(seed), WINDOW);
    assert.deepEqual(selectPcm(changed), selectPcm(wav));
  }
});

test("adaptive transform: exact inverse, a counted 6-byte header, and only closed-set candidates decode", () => {
  const t = adaptiveTransform();
  const inputs = [
    new Uint8Array(0), Uint8Array.of(1, 2, 3),
    generateFixture("pcm-wav-s16-stereo", 1, "x", 40001).bytes,
    generateFixture("pcm-wav-s16-stereo", 1, "y", WINDOW + 4097).bytes,
    generateFixture("structured-text", 1, "x", 30000).bytes,
    generateFixture("random-bytes", 1, "x", 30000).bytes,
    new Uint8Array(65616), // near-silence: all zero samples behind no header (raw window)
  ];
  for (const x of inputs) {
    const y = t.forward(x);
    const choice = adaptiveChoice(y);
    assert.ok(choice && choice.sampledBytes <= WINDOW);
    assert.ok(y.length <= x.length + ADAPTIVE_HEADER_BYTES + 1 + 12 + 14 + 12 * Math.ceil(x.length / 16384) + 64);
    assert.deepEqual(t.inverse(y), x);
    assert.deepEqual(t.apply(x, t.select(x)), y, "forward = apply(select)");
  }
  const y = t.forward(inputs[2]);
  const bad = y.slice(); bad[1] = ADAPTIVE_PCM_V1.candidates.length;
  assert.throws(() => t.inverse(bad), (e) => e.reason === "adaptive_candidate");
  const overBudget = y.slice(); overBudget[5] = 0xff;
  assert.throws(() => t.inverse(overBudget), (e) => e.reason === "adaptive_budget");
});

test("adaptive arm: selection is its own timed stage inside the encode window; every trial verifies", async () => {
  const arm = createArm("research:adaptive.v1/pcm+zstd/v1@3", { chunkRawBytes: 65536 });
  assert.deepEqual(arm.descriptor.encodeStages, ["select", "transform", "container"]);
  const ds = buildSyntheticDataset({
    datasetId: "p07/adaptive", seed: "adaptive",
    splitRule: { schema: "riemann-split-rule/v1", seed: "s", permille: { train: 1000, development: 0, held_out: 0 } },
    families: [{ generatorId: "pcm-wav-s16-stereo", files: 2, length: WINDOW + 30001 }, { generatorId: "structured-text", files: 1, length: 20000 }],
  });
  const arms = ["zstd/v1@3", "research:adaptive.v1/pcm+zstd/v1@3", "research:wav.v1/none/lift53x4/planes+zstd/v1@3"].map((id) => createArm(id, { chunkRawBytes: 65536 }));
  const { trials, report } = await runBenchmark({
    runLabel: "p07-adaptive", manifest: ds.manifest, files: ds.files, splits: ["train"], purpose: "development_evaluation",
    ledger: new SplitAccessLedger(manifestSha256(ds.manifest)), arms, baselineArmId: "zstd/v1@3", repetitions: 1, warmup: 0,
    seed: "1", chunkRawBytes: 65536, contention: "contended", provider: collectProviderIdentity(null), host: collectHostFacts(),
    budget: { maxWallNs: null, maxOutputBytes: null, trialTimeoutNs: null }, bootstrapIterations: 50,
  });
  assert.ok(trials.every((t) => t.outcome === "ok" && t.restorationVerified && t.independentVerification === "passed"));
  for (const t of trials.filter((x) => x.armId.startsWith("research:adaptive"))) {
    assert.deepEqual(t.stages.filter((s) => s.side === "encode").map((s) => s.stage), ["select", "transform", "container"]);
  }
  assert.equal(report.truncated, false);
});

function trial(fileId, armId, bytes, { split = "held_out", family = "pcm-wav", inputBytes = 100000, outcome = "ok", repetition = 0 } = {}) {
  return {
    fileId, armId, family, split, phase: "timed", repetition, outcome, inputBytes: String(inputBytes),
    outputBytes: bytes === null ? null : String(bytes), restorationVerified: outcome === "ok", independentVerification: outcome === "ok" ? "passed" : "failed",
  };
}

function run(pairs, opts) {
  return pairs.flatMap(([z, a, extra = {}], i) => [trial(`f${i}`, H_CMP_2_RULE.baselineArm, z, { ...opts, ...extra }), trial(`f${i}`, H_CMP_2_RULE.candidateArm, a, { ...opts, ...extra })]);
}

test("H-CMP-2 statistic: bytes-weighted aggregate AND per-file worst case with the declared 64-byte floor", () => {
  const ok = evaluateHCmp2(run([[10000, 9000], [20000, 18000], [800, 864, { inputBytes: 65616 }], [5000, 5050]]));
  assert.equal(ok.verdict, "supported", ok.reasons.join("; "));
  assert.equal(ok.decides, true);
  assert.deepEqual(ok.nearConstantFileIds, ["f2"], "near-constant files are listed and still counted");
  assert.equal(ok.aggregate.candidateBytes, 9000 + 18000 + 864 + 5050);

  const floorExceeded = evaluateHCmp2(run([[10000, 9000], [20000, 18000], [800, 865], [5000, 5050]]));
  assert.equal(floorExceeded.verdict, "not_supported", "65 bytes over an 800-byte file exceeds max(8, 64)");
  assert.equal(floorExceeded.worstCase.worstFileId, "f2");

  const onePercent = evaluateHCmp2(run([[100000, 90000], [100000, 90000], [100000, 90000], [100000, 101001]]));
  assert.equal(onePercent.worstCase.holds, false, "1,001 bytes over a 100,000-byte file exceeds ⌈1%⌉ = 1,000");
  assert.equal(evaluateHCmp2(run([[100000, 90000], [100000, 90000], [100000, 90000], [100000, 101000]])).worstCase.holds, true);

  const weakAggregate = evaluateHCmp2(run([[10000, 9600], [10000, 9500], [10000, 9500], [10000, 9500]]));
  assert.equal(weakAggregate.aggregate.holds, false, "4.75% is short of 5%");
  assert.equal(weakAggregate.verdict, "not_supported");
});

test("H-CMP-2 statistic: missing, failed or unstable trials and too few files make the evaluation invalid", () => {
  const base = [[10000, 9000], [20000, 18000], [5000, 4000], [7000, 6000]];
  assert.equal(evaluateHCmp2(run(base.slice(0, 3))).verdict, "invalid");
  const failed = run(base);
  failed[1] = { ...failed[1], outcome: "failed", restorationVerified: false };
  assert.equal(evaluateHCmp2(failed).verdict, "invalid");
  const unstable = [...run(base), trial("f0", H_CMP_2_RULE.candidateArm, 9001, { repetition: 1 })];
  assert.match(evaluateHCmp2(unstable).reasons.join(" "), /different sizes/);
  const missing = run(base).filter((t) => !(t.fileId === "f3" && t.armId === H_CMP_2_RULE.candidateArm));
  assert.equal(evaluateHCmp2(missing).verdict, "invalid");
  const dev = evaluateHCmp2(run(base, { split: "train" }), "train");
  assert.equal(dev.decides, false, "a development split never decides");
  assert.equal(evaluateHCmp2(run(base, { split: "train" })).verdict, "invalid", "held-out evaluation ignores development files");
});

test("H-CMP-2 is a new frozen v1 record beside an unchanged H-CMP-1, with an admitted dataset-arms lane", () => {
  const h = hypothesis("H-CMP-2");
  assert.equal(h.version, 1);
  assert.equal(h.phase, "P07");
  assert.equal(h.derivation, "existing_method");
  assert.match(h.primaryMetric, /Σ A_f ≤ 0\.95 · Σ Z_f/);
  assert.match(h.primaryMetric, /max\(⌈Z_f\/100⌉, 64\)/);
  assert.match(h.holdoutPolicy, /never read by any earlier measurement/);
  const h1 = hypothesis("H-CMP-1");
  assert.equal(h1.version, 1);
  assert.equal(h1.primaryMetric, "Complete artifact bytes including all framing and transform parameters, per family, with paired intervals.");
  assert.equal(new Set(HYPOTHESES.map((x) => x.hypothesisId)).size, HYPOTHESES.length);

  const lane = laneHarness("H-CMP-2");
  assert.equal(lane.kind, "dataset-arms");
  assert.equal(lane.provider, "bench");
  for (const arm of H_CMP_2_ARMS) {
    assert.ok(parseArmId(arm), arm);
    assert.equal(lane.allowsArm(arm), true, arm);
  }
  assert.ok(H_CMP_2_ARMS.includes(H_CMP_2_RULE.candidateArm) && H_CMP_2_ARMS.includes(H_CMP_2_RULE.baselineArm));
  assert.equal(lane.allowsArm("research:xor_prev.v1/u32+zstd/v1@3"), false, "only the frozen arm set");
  assert.equal(lane.allowsArm("research:adaptive.v1/pcm+zstd/v1@9"), false);
  assert.equal(laneHarness("H-CMP-1").allowsArm("research:adaptive.v1/pcm+zstd/v1@3"), true, "H-CMP-1 admits every registered arm, as before");
  const view = experimentLanes(true, null).find((l) => l.hypothesisId === "H-CMP-2");
  assert.deepEqual([view.available, view.kind], [true, "dataset-arms"]);
});
