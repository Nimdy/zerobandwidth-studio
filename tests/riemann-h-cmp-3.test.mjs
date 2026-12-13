/**
 * P16-T05 — H-CMP-3 v1: the frozen statistic (evaluateHCmp3), the kernel arm (a research arm run with an accelerated
 * sample kernel, every artifact checked against the TypeScript reference's bytes by the runner), the lane that is the
 * only one admitting it, and the benchmark provider's refusal to time the reference under the kernel arm's name.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  H_CMP_2_RULE,
  H_CMP_3_ARMS,
  H_CMP_3_KERNEL_ID,
  H_CMP_3_RULE,
  KERNEL_ARM_BUILD_PATH,
  KERNEL_ARM_KERNEL_ID,
  collectHostFacts,
  collectProviderIdentity,
  createArm,
  createKernelArm,
  evaluateHCmp3,
  forwardSamplesReference,
  installedSampleKernel,
  inverseSamplesReference,
  parseArmId,
  parseKernelArmId,
  runBenchmark,
} from "../lib/riemann/benchmarks/index.ts";
import { DATASET_MANIFEST_SCHEMA, SeededRng, SplitAccessLedger, manifestSha256 } from "../lib/riemann/datasets/index.ts";
import { experimentLanes, laneHarness } from "../lib/riemann/experiment-lanes.ts";
import { HYPOTHESES, hypothesis } from "../lib/riemann/research/hypotheses.ts";

const R = H_CMP_3_RULE;
const sha = (b) => createHash("sha256").update(b).digest("hex");

// ── the statistic ────────────────────────────────────────────────────────────────────────────────────────────────

function trial(fileId, armId, { bytes, enc, dec = 1000, rep = 0, outcome = "ok", reason = null, split = "held_out" }) {
  return {
    trialIndex: 0, fileId, armId, family: "pcm-wav", split, phase: "timed", repetition: rep, outcome, reason,
    inputBytes: "5760044", outputBytes: outcome === "ok" ? String(bytes) : null, encodeNs: outcome === "ok" ? String(enc) : null,
    decodeNs: outcome === "ok" ? String(dec) : null, restorationVerified: outcome === "ok", independentVerification: outcome === "ok" ? "passed" : "not_run",
  };
}

/** files: [{z, a, zEnc, tEnc, nEnc}] with per-rep jitter from a seeded stream; every arm gets R.repetitions trials. */
function run(files, { jitter = 0.02, seed = "s", mutate = null } = {}) {
  const rng = new SeededRng("h-cmp-3-test", seed);
  const j = (x) => Math.round(x * (1 + jitter * (2 * rng.nextUnit() - 1)));
  const out = [];
  files.forEach((f, i) => {
    for (let rep = 0; rep < R.repetitions; rep++) {
      out.push(trial(`f${i}`, R.baselineArm, { bytes: f.z, enc: j(f.zEnc), rep }));
      out.push(trial(`f${i}`, R.candidateArm, { bytes: f.a, enc: j(f.tEnc), rep }));
      out.push(trial(`f${i}`, R.kernelArm, { bytes: f.a, enc: j(f.nEnc), rep }));
    }
  });
  return mutate ? mutate(out) : out;
}

const GOOD = [
  { z: 5_500_000, a: 4_000_000, zEnc: 30e6, tEnc: 160e6, nEnc: 50e6 },
  { z: 5_400_000, a: 4_100_000, zEnc: 31e6, tEnc: 170e6, nEnc: 52e6 },
  { z: 5_600_000, a: 4_300_000, zEnc: 29e6, tEnc: 150e6, nEnc: 48e6 },
  { z: 5_300_000, a: 4_050_000, zEnc: 30e6, tEnc: 165e6, nEnc: 55e6 },
];

test("H-CMP-3: size is H-CMP-2's rule unchanged; latency is decided on its bootstrap interval; both must hold", () => {
  const e = evaluateHCmp3(run(GOOD));
  assert.equal(e.verdict, "supported", JSON.stringify([e.size.reasons, e.latency.reasons, e.conformance.reasons]));
  assert.equal(e.decides, true);
  assert.equal(e.size.verdict, "supported");
  assert.equal(e.conformance.verdict, "passed");
  assert.equal(e.conformance.kernelTrialsOk, 4 * R.repetitions);
  assert.equal(e.latency.verdict, "supported");
  assert.ok(e.latency.aggregate.high <= 0.5 && e.latency.aggregate.low <= e.latency.aggregate.ratio && e.latency.aggregate.ratio <= e.latency.aggregate.high);
  assert.ok(e.latency.overhead.referenceOverZstdNs > 0);
  assert.ok(e.latency.overhead.remainingShare > 0 && e.latency.overhead.remainingShare < 0.25, "the overhead share left by the kernel is descriptive");
  // Deterministic: the same trials give the same interval.
  assert.deepEqual(evaluateHCmp3(run(GOOD)).latency.aggregate, e.latency.aggregate);

  // The size half fails exactly where H-CMP-2's rule fails.
  const big = GOOD.map((f, i) => (i === 0 ? { ...f, a: 5_600_000 } : f));
  const s = evaluateHCmp3(run(big));
  assert.equal(s.size.verdict, "not_supported");
  assert.equal(s.size.worstCase.worstFileId, "f0");
  assert.equal(s.latency.verdict, "supported");
  assert.equal(s.verdict, "not_supported");
});

test("H-CMP-3 latency: a file not faster, an interval above 0.50, and an interval straddling 0.50", () => {
  const slowFile = GOOD.map((f, i) => (i === 2 ? { ...f, nEnc: 151e6 } : f));
  const a = evaluateHCmp3(run(slowFile, { jitter: 0 }));
  assert.equal(a.latency.everyFileFaster, false);
  assert.equal(a.latency.verdict, "not_supported");

  const weak = GOOD.map((f) => ({ ...f, nEnc: f.tEnc * 0.7 }));
  assert.equal(evaluateHCmp3(run(weak)).latency.verdict, "not_supported", "Σn/Σt ≈ 0.70: the whole interval is above 0.50");

  // Ratios that straddle the threshold: two files well below, two well above, with noisy repetitions.
  const straddle = [
    { ...GOOD[0], nEnc: 0.30 * GOOD[0].tEnc }, { ...GOOD[1], nEnc: 0.70 * GOOD[1].tEnc },
    { ...GOOD[2], nEnc: 0.32 * GOOD[2].tEnc }, { ...GOOD[3], nEnc: 0.68 * GOOD[3].tEnc },
  ];
  const c = evaluateHCmp3(run(straddle, { jitter: 0.3 }));
  assert.ok(c.latency.aggregate.low <= 0.5 && c.latency.aggregate.high > 0.5, JSON.stringify(c.latency.aggregate));
  assert.equal(c.latency.verdict, "inconclusive");
  assert.equal(c.verdict, "inconclusive", "an inconclusive claim keeps the overall verdict inconclusive");
});

test("H-CMP-3 conformance: a kernel trial that differs from the reference fails the latency claim; other gaps are invalid", () => {
  const differs = run(GOOD, {
    mutate: (ts) => ts.map((t) => (t.fileId === "f1" && t.armId === R.kernelArm && t.repetition === 3
      ? { ...trial("f1", R.kernelArm, { rep: 3, outcome: "failed", reason: { code: "reference_conformance", detail: "differs at byte 9" } }) } : t)),
  });
  const d = evaluateHCmp3(differs);
  assert.equal(d.conformance.verdict, "failed");
  assert.equal(d.latency.verdict, "not_supported");
  assert.equal(d.verdict, "not_supported");

  const sizeDiffers = run(GOOD, { mutate: (ts) => ts.map((t) => (t.fileId === "f0" && t.armId === R.kernelArm ? { ...t, outputBytes: "4000001" } : t)) });
  assert.equal(evaluateHCmp3(sizeDiffers).conformance.verdict, "failed", "a size the reference did not write is a conformance failure");

  const missingRep = run(GOOD, { mutate: (ts) => ts.filter((t) => !(t.fileId === "f2" && t.armId === R.kernelArm && t.repetition === 9)) });
  const m = evaluateHCmp3(missingRep);
  assert.equal(m.conformance.verdict, "incomplete");
  assert.equal(m.latency.verdict, "invalid");
  assert.equal(m.verdict, "invalid");

  assert.equal(evaluateHCmp3(run(GOOD.slice(0, 3))).verdict, "invalid", "at least four held-out files");
  const dev = evaluateHCmp3(run(GOOD).map((t) => ({ ...t, split: "train" })), "train");
  assert.equal(dev.decides, false, "a development split never decides");
});

// ── the kernel arm, through the real runner ──────────────────────────────────────────────────────────────────────

/** s16 stereo 48 kHz: a smooth two-channel tone (the selector picks a sample pipeline, so decode runs the kernel too). */
function toneWav(frames) {
  const data = new Uint8Array(frames * 4);
  const view = new DataView(data.buffer);
  for (let f = 0; f < frames; f++) {
    const v = Math.round(9000 * Math.sin((2 * Math.PI * f) / 97));
    view.setInt16(4 * f, v, true);
    view.setInt16(4 * f + 2, v + ((f * 7) % 5) - 2, true);
  }
  return wavOf(data);
}

function noiseWav(frames, seed) {
  return wavOf(new SeededRng("h-cmp-3-noise", seed).fillBytes(new Uint8Array(frames * 4)));
}

function wavOf(data) {
  const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  const head = [..."RIFF"].map((c) => c.charCodeAt(0)).concat(u32(36 + data.length), [..."WAVEfmt "].map((c) => c.charCodeAt(0)),
    u32(16), [1, 0, 2, 0], u32(48000), u32(192000), [4, 0, 16, 0], [..."data"].map((c) => c.charCodeAt(0)), u32(data.length));
  const out = new Uint8Array(head.length + data.length);
  out.set(head, 0);
  out.set(data, head.length);
  return out;
}

function registeredDataset(files) {
  const entries = files.map((bytes, i) => ({
    fileId: `pcm-wav/n${i}`, family: "pcm-wav", sourceGroup: `noise/g${i}`, split: "train", sha256: sha(bytes), byteLength: String(bytes.length),
    layout: { dtype: "opaque", byteOrder: "none" }, provenance: { kind: "registered", owner: "test", license: "test", acquisition: "test" },
    reconstructionBoundary: "whole_file",
  }));
  const manifest = { schema: DATASET_MANIFEST_SCHEMA, datasetId: "p16/kernel-arm", splitRule: { schema: "riemann-split-rule/v1", seed: "k", permille: { train: 1000, development: 0, held_out: 0 } }, entries };
  return { manifest, files: new Map(entries.map((e, i) => [e.fileId, files[i]])) };
}

/** A kernel built from the reference itself (conforming), optionally corrupting the selection window only. */
function referenceKernel({ zeroWindow = false, declineInverse = false } = {}) {
  const stats = { forwardCalls: 0, inverseCalls: 0, declined: 0 };
  const seen = { installedDuringCall: 0 };
  return {
    kernelId: KERNEL_ARM_KERNEL_ID, stats, seen,
    forward(bytes, spec) {
      stats.forwardCalls++;
      if (installedSampleKernel() === KERNEL_ARM_KERNEL_ID) seen.installedDuringCall++;
      const ref = forwardSamplesReference(bytes, spec);
      // The selection window (≤ 256 KiB): zeros make every pipeline candidate look free, so the selector picks a
      // different candidate than the reference would; the whole-file apply is then exact, so the artifact is valid
      // and restores correctly. Only a byte comparison against the reference arm can see the difference.
      return zeroWindow && bytes.length <= 262144 ? new Uint8Array(ref.length) : ref;
    },
    inverse(stream, spec) {
      stats.inverseCalls++;
      if (declineInverse) { stats.declined++; return null; }
      return inverseSamplesReference(stream, spec);
    },
  };
}

async function runArms(arms, ds) {
  return runBenchmark({
    runLabel: "p16-kernel-arm", manifest: ds.manifest, files: ds.files, splits: ["train"], purpose: "development_evaluation",
    ledger: new SplitAccessLedger(manifestSha256(ds.manifest)), arms, baselineArmId: "zstd/v1@3", repetitions: 2, warmup: 0,
    seed: "1", chunkRawBytes: 4194304, contention: "contended", provider: collectProviderIdentity(null), host: collectHostFacts(),
    budget: { maxWallNs: null, maxOutputBytes: null, trialTimeoutNs: null }, bootstrapIterations: 20,
  });
}

const COND = { chunkRawBytes: 4194304 };

test("kernel arm: a conforming kernel is installed only inside its own calls and writes the reference's bytes", async () => {
  const ds = registeredDataset([noiseWav(100000, "a"), toneWav(70000)]);
  const kernel = referenceKernel();
  const arms = [createArm("zstd/v1@3", COND), createArm(R.candidateArm, COND), createKernelArm(R.kernelArm, COND, kernel)];
  assert.equal(arms[2].descriptor.armId, R.kernelArm);
  assert.deepEqual({ ...arms[2].descriptor, armId: null }, { ...arms[1].descriptor, armId: null }, "same matched descriptor as its reference");
  const { trials } = await runArms(arms, ds);
  assert.ok(trials.every((t) => t.outcome === "ok"), JSON.stringify(trials.filter((t) => t.outcome !== "ok").map((t) => t.reason)));
  for (const f of ds.manifest.entries) {
    const ref = trials.filter((t) => t.fileId === f.fileId && t.armId === R.candidateArm).map((t) => t.outputBytes);
    const ker = trials.filter((t) => t.fileId === f.fileId && t.armId === R.kernelArm).map((t) => t.outputBytes);
    assert.deepEqual(ker, ref);
  }
  assert.ok(kernel.stats.forwardCalls > 0 && kernel.stats.inverseCalls > 0, "the kernel ran");
  assert.equal(kernel.seen.installedDuringCall, kernel.stats.forwardCalls, "every kernel call happened while it was installed");
  assert.equal(installedSampleKernel(), null, "nothing stays installed after the run");
});

test("kernel arm: a kernel whose artifact differs from the reference fails its trials (reference_conformance)", async () => {
  // Noise: the reference selector keeps plain zstd; the corrupting kernel steers it to a pipeline candidate.
  const ds = registeredDataset([noiseWav(100000, "c")]);
  const arms = [createArm("zstd/v1@3", COND), createArm(R.candidateArm, COND), createKernelArm(R.kernelArm, COND, referenceKernel({ zeroWindow: true }))];
  const { trials } = await runArms(arms, ds);
  const kernelTrials = trials.filter((t) => t.armId === R.kernelArm);
  assert.equal(kernelTrials.length, 2);
  for (const t of kernelTrials) {
    assert.equal(t.restorationVerified, true, "the artifact restores: only the byte comparison can see it");
    assert.equal(t.outcome, "failed");
    assert.equal(t.reason.code, "reference_conformance");
  }
  assert.ok(trials.filter((t) => t.armId !== R.kernelArm).every((t) => t.outcome === "ok"), "the other arms are unaffected");
});

test("kernel arm: a declined call fails the trial instead of timing the reference under the kernel's name", async () => {
  const ds = registeredDataset([noiseWav(70000, "d")]);
  const arms = [createArm("zstd/v1@3", COND), createKernelArm("research:wav.v1/none/delta/planes+zstd/v1@3+native:zbr_samples/abi1", COND, referenceKernel({ declineInverse: true }))];
  const { trials } = await runArms(arms, ds);
  const k = trials.filter((t) => t.armId.endsWith(KERNEL_ARM_KERNEL_ID));
  assert.ok(k.length > 0 && k.every((t) => t.outcome === "failed" && t.reason.code === "decode_error" && /declined/.test(t.reason.detail)), JSON.stringify(k.map((t) => t.reason)));
  assert.throws(() => createKernelArm(R.kernelArm, COND, { ...referenceKernel(), kernelId: "native:other/abi9" }), (e) => e.details?.reason === "kernel_id");
  assert.throws(() => createKernelArm("zstd/v1@3+native:zbr_samples/abi1", COND, referenceKernel()), (e) => e.details?.reason === "arm_id");
});

// ── the record, the lane and the provider ────────────────────────────────────────────────────────────────────────

test("H-CMP-3 is a new frozen v1 record beside unchanged H-CMP-1/H-CMP-2, and the only lane that admits the kernel arm", () => {
  const h = hypothesis("H-CMP-3");
  assert.equal(h.version, 1);
  assert.equal(h.phase, "P16");
  assert.match(h.primaryMetric, /evaluateHCmp3/);
  assert.equal(hypothesis("H-CMP-2").phase, "P07");
  assert.equal(new Set(HYPOTHESES.map((x) => x.hypothesisId)).size, HYPOTHESES.length);
  assert.equal(H_CMP_3_KERNEL_ID, KERNEL_ARM_KERNEL_ID);
  assert.equal(R.kernelArm, `${R.candidateArm}+${KERNEL_ARM_KERNEL_ID}`);
  assert.deepEqual([R.candidateArm, R.baselineArm], [H_CMP_2_RULE.candidateArm, H_CMP_2_RULE.baselineArm]);
  assert.deepEqual(parseKernelArmId(R.kernelArm), { baseArmId: R.candidateArm, kernelId: KERNEL_ARM_KERNEL_ID });
  assert.equal(parseArmId(R.kernelArm), null, "the kernel arm is not a production or plain research arm id");

  const lane = laneHarness("H-CMP-3");
  assert.equal(lane.kind, "dataset-arms");
  for (const arm of H_CMP_3_ARMS) assert.equal(lane.allowsArm(arm), true, arm);
  assert.equal(lane.allowsArm("research:wav.v1/none/delta/planes+zstd/v1@3"), false, "only the frozen arm set");
  assert.equal(laneHarness("H-CMP-2").allowsArm(R.kernelArm), false);
  assert.equal(laneHarness("H-CMP-1").allowsArm(R.kernelArm), false);
  const view = experimentLanes(true, null).find((l) => l.hypothesisId === "H-CMP-3");
  assert.deepEqual([view.available, view.kind], [true, "dataset-arms"]);
});

test("bench provider: a job naming the kernel arm refuses (exit 3) when the kernel is not built at the fixed path", () => {
  const provider = fileURLToPath(new URL("../scripts/riemann/providers/bench-provider.mjs", import.meta.url));
  const built = existsSync(path.join(path.dirname(provider), "../../..", KERNEL_ARM_BUILD_PATH));
  const wavBytes = noiseWav(5000, "e");
  const ds = registeredDataset([wavBytes]);
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-h-cmp-3-attempt-"));
  try {
    writeFileSync(path.join(dir, "bench.json"), JSON.stringify({
      schema: "riemann-bench-job/v1", runLabel: "h-cmp-3-provider", datasetManifest: ds.manifest, splits: ["train"], purpose: "development_evaluation",
      priorAccessEvents: [], arms: ["zstd/v1@3", R.candidateArm, R.kernelArm], baselineArmId: "zstd/v1@3", repetitions: 1, warmup: 0,
      seed: "p", chunkRawBytes: 4194304, contention: "contended", implementationCommit: null,
      budget: { maxWallSeconds: 120, maxOutputBytes: "100000000", trialTimeoutSeconds: null }, bootstrapIterations: 10,
    }));
    const inputs = path.join(dir, "inputs");
    mkdirSync(inputs);
    writeFileSync(path.join(inputs, sha(wavBytes)), wavBytes);
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", provider, "--attempt-dir", dir], { encoding: "utf8", timeout: 60000 });
    const result = JSON.parse(readFileSync(path.join(dir, "result.json"), "utf8"));
    if (!built) {
      assert.equal(r.status, 3, r.stderr);
      assert.equal(result.code, "PROVIDER_UNAVAILABLE");
      assert.match(result.reason, /^native_(not_built|platform_unqualified)$/);
      assert.equal(existsSync(path.join(dir, "report.json")), false, "no report: nothing was timed under the kernel arm's name");
    } else {
      // A host where the kernel is built at the fixed path: the kernel arm runs and conforms.
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stderr, /kernel native:zbr_samples\/abi1 build .* sha256 [0-9a-f]{64}/);
      const report = JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8"));
      assert.ok(report.trials.every((t) => t.outcome === "ok"));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
