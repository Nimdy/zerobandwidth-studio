/**
 * P14 — the optional native sample-pipeline kernel (native/riemann/, lib/riemann/native-samples-server.ts).
 *
 * The TypeScript pipeline is the REFERENCE and stays unchanged; the kernel is admitted only when it reproduces the
 * reference's bytes. This file builds the addon from source with the host gcc into a temporary directory and checks:
 *  - conformance: golden vectors over every stage combination, width, 1–8 channels and the awkward lengths (empty,
 *    partial frames, modular block boundaries, extreme words), plus seeded fuzz, forward and inverse, byte for byte;
 *  - corrupt and hostile streams: the kernel declines whatever the reference refuses, and with the kernel installed
 *    the pipeline raises the reference's own typed error (the kernel never decides what an error means);
 *  - the whole H-CMP-2 candidate arm (selection, transform, container, envelope) and its decode are byte-identical
 *    with and without the kernel, and so is the adaptive selection's every estimate;
 *  - resource refusal (P14-T06): unqualified host, no path, missing file, a file the loader refuses, an ABI mismatch,
 *    a kernel whose bytes differ (self-test), and an input over the 64 MiB bound all leave the TypeScript reference
 *    as the implementation; the kernel starts no thread and never writes its input.
 * Without gcc (a fresh install may have none) the build is refused and the test asserts the reference fallback.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ADAPTIVE_PCM_V1,
  SAMPLE_STAGE_VARIANTS,
  TransformStreamError,
  createArm,
  forwardSamples,
  forwardSamplesReference,
  installSampleKernel,
  installedSampleKernel,
  inverseSamples,
  inverseSamplesReference,
  selectPcm,
} from "../lib/riemann/benchmarks/index.ts";
import { SeededRng } from "../lib/riemann/datasets/index.ts";
import { NATIVE_SAMPLE_KERNEL_ABI, loadNativeSampleKernel, selfTestCases } from "../lib/riemann/native-samples-server.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const work = mkdtempSync(path.join(os.tmpdir(), "zb-riemann-native-"));
test.after(() => rmSync(work, { recursive: true, force: true }));

function hasGcc() {
  try { execFileSync("gcc", ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
}
const HOST_QUALIFIED = process.platform === "linux" && process.arch === "arm64";
const GCC = hasGcc();
const addonPath = path.join(work, "build", "zbr_samples.node");
let built = false;
if (GCC) {
  execFileSync(process.execPath, [path.join(ROOT, "scripts/riemann/build-native.mjs"), "--out", path.join(work, "build")], { stdio: "ignore" });
  built = true;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");

function nativeKernel() {
  const loaded = loadNativeSampleKernel({ path: addonPath });
  if (!HOST_QUALIFIED) {
    assert.equal(loaded.ok, false);
    assert.equal(loaded.reason, "platform_unqualified");
    return null;
  }
  assert.equal(loaded.ok, true, loaded.ok ? "" : `${loaded.reason}: ${loaded.detail}`);
  return loaded.kernel;
}
const kernel = built ? nativeKernel() : null;
const addon = built && HOST_QUALIFIED ? (await import("node:module")).createRequire(import.meta.url)(addonPath) : null;

function withKernel(fn) {
  const previous = installSampleKernel(kernel);
  try { return fn(); } finally { installSampleKernel(previous); }
}
async function withKernelAsync(fn) {
  const previous = installSampleKernel(kernel);
  try { return await fn(); } finally { installSampleKernel(previous); }
}

const ALL_STAGES = [];
for (const inter of ["none", "modmat"]) for (const predictor of ["none", "delta", "lift53"]) for (const layout of ["words", "planes"]) {
  for (const levels of predictor === "lift53" ? [1, 4, 16] : [1]) ALL_STAGES.push({ inter, predictor, levels, layout });
}

/** Sample words: extremes, zeros, a random walk and noise, then the bytes in little-endian order. */
function sampleBytes(rng, width, channels, frames, tail) {
  const out = new Uint8Array(frames * width * channels + tail);
  const lo = -(2 ** (8 * width - 1)), hi = 2 ** (8 * width - 1) - 1;
  const walk = new Array(channels).fill(0);
  for (let f = 0; f < frames; f++) for (let k = 0; k < channels; k++) {
    const pick = rng.nextInt(16);
    walk[k] = Math.max(lo, Math.min(hi, walk[k] + rng.nextInt(2001) - 1000));
    const v = pick === 0 ? lo : pick === 1 ? hi : pick === 2 ? 0 : pick === 3 ? (rng.nextU32() | 0) : walk[k];
    for (let b = 0; b < width; b++) out[(f * channels + k) * width + b] = (v >> (8 * b)) & 0xff;
  }
  for (let i = frames * width * channels; i < out.length; i++) out[i] = rng.nextInt(256);
  return out;
}

function reasonOf(fn) {
  try { fn(); return null; } catch (error) { return error instanceof TransformStreamError ? error.reason : `${error?.name}:${error?.message}`; }
}

test("the build is refused cleanly without gcc, and the reference stays the implementation", () => {
  if (GCC) {
    assert.equal(built, true);
    const record = JSON.parse(readFileSync(path.join(work, "build", "build.json"), "utf8"));
    assert.equal(record.abi, NATIVE_SAMPLE_KERNEL_ABI);
    assert.equal(record.output.sha256, sha(readFileSync(addonPath)));
  } else {
    const loaded = loadNativeSampleKernel({ path: addonPath });
    assert.equal(loaded.ok, false);
    assert.ok(["not_built", "platform_unqualified"].includes(loaded.reason));
  }
  assert.equal(installedSampleKernel(), null, "nothing installs a kernel by default");
});

test("golden vectors: every stage, width and channel count, forward and inverse, byte for byte", () => {
  if (!kernel) return assertFallbackOnly();
  const rng = new SeededRng("riemann-test/native-golden", "1");
  let cases = 0;
  for (const width of [2, 3, 4]) {
    for (const channels of [1, 2, 3, 8]) {
      for (const frames of [0, 1, 2, 3, 5, 4095, 4096, 4097, 8192 + 7]) {
        for (const stages of ALL_STAGES) {
          if (frames > 4097 && stages.levels === 16) continue;
          const tail = frames % 3 === 0 ? 0 : rng.nextInt(width * channels);
          const bytes = sampleBytes(rng, width, channels, frames, tail);
          const spec = { width, channels, ...stages };
          const ref = forwardSamplesReference(bytes, spec);
          const nat = kernel.forward(bytes, spec);
          assert.ok(nat, `kernel declined ${JSON.stringify(spec)} frames=${frames}`);
          assert.equal(sha(nat), sha(ref), `forward ${JSON.stringify(spec)} frames=${frames}`);
          const back = kernel.inverse(ref, spec);
          assert.ok(back);
          assert.equal(sha(back), sha(bytes), `inverse ${JSON.stringify(spec)} frames=${frames}`);
          cases++;
        }
      }
    }
  }
  assert.ok(cases > 1500, `${cases} golden cases`);
  assert.equal(kernel.stats.declined, 0);
});

function assertFallbackOnly() {
  // No kernel on this host: the pipeline is the reference, so the reference must round-trip.
  const rng = new SeededRng("riemann-test/native-fallback", "1");
  const bytes = sampleBytes(rng, 2, 2, 5000, 1);
  const spec = { width: 2, channels: 2, ...SAMPLE_STAGE_VARIANTS[5] };
  assert.deepEqual(inverseSamples(forwardSamples(bytes, spec), spec), bytes);
}

test("seeded fuzz: random specs, lengths and contents agree with the reference", () => {
  if (!kernel) return assertFallbackOnly();
  const rng = new SeededRng("riemann-test/native-fuzz", "1");
  for (let i = 0; i < 600; i++) {
    const width = [2, 3, 4][rng.nextInt(3)];
    const channels = 1 + rng.nextInt(8);
    const stages = ALL_STAGES[rng.nextInt(ALL_STAGES.length)];
    const spec = { width, channels, ...stages };
    const len = rng.nextInt(i % 10 === 0 ? 70000 : 3000);
    const bytes = new Uint8Array(len);
    if (i % 2) for (let j = 0; j < len; j++) bytes[j] = rng.nextInt(256);
    else bytes.set(sampleBytes(rng, width, channels, Math.floor(len / (width * channels)), len % (width * channels)));
    const ref = forwardSamplesReference(bytes, spec);
    assert.equal(sha(kernel.forward(bytes, spec)), sha(ref), `fuzz ${i} forward ${JSON.stringify(spec)} len=${len}`);
    assert.equal(sha(kernel.inverse(ref, spec)), sha(bytes), `fuzz ${i} inverse`);
  }
});

test("corrupt and hostile streams: the kernel declines what the reference refuses, and the reference's error is raised", () => {
  if (!kernel) return assertFallbackOnly();
  const rng = new SeededRng("riemann-test/native-hostile", "1");
  let refused = 0, decoded = 0;
  for (let i = 0; i < 1500; i++) {
    const width = [2, 3, 4][rng.nextInt(3)];
    const channels = 1 + rng.nextInt(4);
    const stages = ALL_STAGES[rng.nextInt(ALL_STAGES.length)];
    const spec = { width, channels, ...stages };
    const bytes = sampleBytes(rng, width, channels, rng.nextInt(9000), rng.nextInt(width * channels));
    let stream = forwardSamplesReference(bytes, spec);
    const mode = rng.nextInt(5);
    if (mode === 0 && stream.length) stream = stream.subarray(0, rng.nextInt(stream.length));
    else if (mode === 1) { stream = stream.slice(); for (let k = 0; k < 1 + rng.nextInt(4); k++) if (stream.length) stream[rng.nextInt(Math.min(stream.length, 64))] ^= 1 << rng.nextInt(8); }
    else if (mode === 2) { stream = stream.slice(); if (stream.length > 20) stream[14 + rng.nextInt(Math.min(stream.length - 14, 80))] ^= 1 << rng.nextInt(8); }
    else if (mode === 3) { const extra = new Uint8Array(stream.length + 1 + rng.nextInt(9)); extra.set(stream); stream = extra; }
    else stream = new Uint8Array(rng.nextInt(200)).map(() => rng.nextInt(256));
    const refReason = reasonOf(() => inverseSamplesReference(stream, spec));
    const nat = kernel.inverse(stream, spec);
    if (refReason === null) {
      assert.ok(nat, `kernel declined a stream the reference decodes (${JSON.stringify(spec)}, mode ${mode})`);
      assert.equal(sha(nat), sha(inverseSamplesReference(stream, spec)));
      decoded++;
    } else {
      assert.equal(nat, null, `kernel decoded a stream the reference refuses (${refReason}, mode ${mode})`);
      assert.equal(withKernel(() => reasonOf(() => inverseSamples(stream, spec))), refReason, "the installed pipeline raises the reference's error");
      refused++;
    }
  }
  assert.ok(refused > 100 && decoded > 100, `refused ${refused}, decoded ${decoded}`);
});

function wav(rng, { channels, bits, frames, extraChunk = false, trailing = 0 }) {
  const width = bits / 8;
  const data = sampleBytes(rng, width, channels, frames, 0);
  const list = extraChunk ? Uint8Array.of(0x4c, 0x49, 0x53, 0x54, 4, 0, 0, 0, 0x49, 0x4e, 0x46, 0x4f) : new Uint8Array(0);
  const head = new Uint8Array(44);
  const dv = new DataView(head.buffer);
  const riff = 36 + list.length + data.length;
  head.set([0x52, 0x49, 0x46, 0x46], 0); dv.setUint32(4, riff, true); head.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, channels, true); dv.setUint32(24, 48000, true);
  dv.setUint32(28, 48000 * channels * width, true); dv.setUint16(32, channels * width, true); dv.setUint16(34, bits, true);
  head.set([0x64, 0x61, 0x74, 0x61], 36); dv.setUint32(40, data.length, true);
  const out = new Uint8Array(44 + list.length + data.length + trailing);
  out.set(head.subarray(0, 36)); out.set(list, 36); out.set(head.subarray(36), 36 + list.length); out.set(data, 44 + list.length);
  return out;
}

test("the H-CMP-2 candidate arm is byte-identical with and without the kernel (selection, artifact, decode)", async () => {
  if (!kernel) return assertFallbackOnly();
  const rng = new SeededRng("riemann-test/native-arm", "1");
  const files = [
    wav(rng, { channels: 2, bits: 16, frames: 90000 }),
    wav(rng, { channels: 1, bits: 16, frames: 70000, extraChunk: true, trailing: 3 }),
    wav(rng, { channels: 2, bits: 24, frames: 30000 }),
    wav(rng, { channels: 3, bits: 32, frames: 9000 }),
    wav(rng, { channels: 2, bits: 16, frames: 10 }),
    new Uint8Array(50000).map(() => rng.nextInt(256)),
  ];
  const conditions = { chunkRawBytes: 65536 };
  const ctx = { now: () => process.hrtime.bigint() };
  const armId = `${ADAPTIVE_PCM_V1.transformId}+zstd/v1@3`;
  const choices = new Set();
  for (const input of files) {
    const refSel = selectPcm(input);
    const natSel = withKernel(() => selectPcm(input));
    assert.deepEqual(natSel, refSel, "the selection and every estimate are identical");
    choices.add(refSel.name);
    const refEnc = await createArm(armId, conditions).encode(input, ctx);
    const natEnc = await withKernelAsync(() => createArm(armId, conditions).encode(input, ctx));
    assert.equal(sha(natEnc.artifact), sha(refEnc.artifact));
    const natDec = await withKernelAsync(() => createArm(armId, conditions).decode(refEnc.artifact, ctx));
    assert.equal(sha(natDec.restored), sha(input));
  }
  assert.ok(choices.size >= 2, `choices exercised: ${[...choices].join(",")}`);
});

test("the load-time self-test covers every stage combination", () => {
  const cases = selfTestCases();
  const keys = new Set(cases.map((c) => `${c.spec.width}/${c.spec.inter}/${c.spec.predictor}/${c.spec.layout}`));
  assert.equal(keys.size, 3 * 2 * 3 * 2);
  assert.ok(cases.some((c) => c.spec.channels > 1 && c.spec.inter === "modmat"));
});

test("P14-T06: every refusal leaves the TypeScript reference as the implementation", () => {
  const unqualified = loadNativeSampleKernel({ path: addonPath, platform: "linux", arch: "x64" });
  assert.deepEqual([unqualified.ok, unqualified.reason], [false, "platform_unqualified"]);
  assert.equal(loadNativeSampleKernel({ path: addonPath, platform: "win32", arch: "arm64" }).reason, "platform_unqualified");
  const q = { platform: "linux", arch: "arm64" };
  assert.equal(loadNativeSampleKernel({ ...q, path: null }).reason, "not_configured");
  assert.equal(loadNativeSampleKernel({ ...q, path: path.join(work, "absent.node") }).reason, "not_built");
  assert.equal(loadNativeSampleKernel({ ...q, path: work }).reason, "not_built");
  const garbage = path.join(work, "garbage.node");
  writeFileSync(garbage, "not an ELF object");
  const g = loadNativeSampleKernel({ ...q, path: garbage });
  assert.deepEqual([g.ok, g.reason], [false, "load_failed"]);
  const fake = (over) => ({ info: () => ({ abi: 1, kernel: "zbr_samples", build: "fake" }), forward: (b, s) => forwardSamplesReference(b, fromVector(s)), inverse: (b, s) => { try { return inverseSamplesReference(b, fromVector(s)); } catch { return 5; } }, ...over });
  assert.equal(loadNativeSampleKernel({ ...q, path: garbage, loadAddon: () => fake({ info: () => ({ abi: 2, kernel: "zbr_samples", build: "x" }) }) }).reason, "abi_mismatch");
  assert.equal(loadNativeSampleKernel({ ...q, path: garbage, loadAddon: () => fake({ info: () => { throw new Error("no"); } }) }).reason, "abi_mismatch");
  assert.equal(loadNativeSampleKernel({ ...q, path: garbage, loadAddon: () => fake({ forward: undefined }) }).reason, "abi_mismatch");
  // A kernel whose bytes differ from the reference in one byte of one stage combination is refused.
  const wrongOnce = fake({ forward: (b, s) => { const r = forwardSamplesReference(b, fromVector(s)); if (s[3] === 2 && s[2] === 1 && r.length > 40) r[40] ^= 1; return r; } });
  const w = loadNativeSampleKernel({ ...q, path: garbage, loadAddon: () => wrongOnce });
  assert.deepEqual([w.ok, w.reason], [false, "self_test_failed"]);
  // A kernel that decodes what the reference refuses is refused too.
  const lenient = fake({ inverse: (b, s) => { try { return inverseSamplesReference(b, fromVector(s)); } catch { return new Uint8Array(1); } } });
  assert.equal(loadNativeSampleKernel({ ...q, path: garbage, loadAddon: () => lenient }).reason, "self_test_failed");
  // A conforming fake passes, so the refusals above are about the defect, not the fake.
  assert.equal(loadNativeSampleKernel({ ...q, path: garbage, loadAddon: () => fake({}) }).ok, true);
  assert.equal(installedSampleKernel(), null);
});

function fromVector(v) {
  return { width: v[0], channels: v[1], inter: ["none", "modmat"][v[2]], predictor: ["none", "delta", "lift53"][v[3]], levels: v[4], layout: ["words", "planes"][v[5]] };
}

test("P14-T06: the kernel stays inside its call: bounded input, no threads, input never written, exact output", () => {
  if (!kernel) return assertFallbackOnly();
  const threads = () => Number(/Threads:\s+(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1]);
  const before = threads();
  const rng = new SeededRng("riemann-test/native-scope", "1");
  const input = sampleBytes(rng, 2, 2, 200000, 1);
  const digest = sha(input);
  const spec = Int32Array.of(2, 2, 1, 1, 1, 1);
  const out = addon.forward(input, spec);
  assert.ok(out instanceof Uint8Array);
  assert.equal(out.byteOffset, 0);
  assert.equal(out.buffer.byteLength, out.length, "the output buffer is exactly the reported size");
  assert.equal(sha(input), digest, "the input is never written");
  assert.equal(threads(), before, "no thread is started");
  // Over the 64 MiB bound the kernel refuses before allocating (ZBR_E_LIMIT = 3); the reference would then run.
  assert.equal(addon.forward(new Uint8Array(64 * 1024 * 1024 + 2), Int32Array.of(2, 1, 0, 1, 1, 1)), 3);
  // Malformed calls are refused with ZBR_E_SPEC (2), never a crash.
  assert.equal(addon.forward(input, Int32Array.of(5, 2, 0, 1, 1, 1)), 2);
  assert.equal(addon.forward(input, Int32Array.of(2, 9, 0, 1, 1, 1)), 2);
  assert.equal(addon.forward(input, Int32Array.of(2, 2, 0, 1, 17, 1)), 2);
  assert.equal(addon.forward(input, new Int32Array(5)), 2);
  assert.equal(addon.forward(Array.from(input.subarray(0, 8)), spec), 2);
  assert.equal(addon.forward(input), 2);
  // The installed pipeline then falls back to the reference for a declined call.
  const small = { width: 2, channels: 1, inter: "none", predictor: "delta", levels: 1, layout: "planes" };
  const declining = { kernelId: "test:declines", forward: () => null, inverse: () => null };
  const previous = installSampleKernel(declining);
  try {
    assert.equal(sha(forwardSamples(input, small)), sha(forwardSamplesReference(input, small)));
  } finally {
    installSampleKernel(previous);
  }
});
