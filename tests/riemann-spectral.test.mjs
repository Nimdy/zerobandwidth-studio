// P09 Part B — the H-SPEC-1 harness: exact reconstruction for every predictor on random and edge inputs, bit-identical
// re-encoding, a complete byte ledger (with a deliberate mutation that drops the coefficient bytes from the count),
// a zeta basis that really is built from the computed ordinates, WAV payload parsing, and the frozen
// development → selection → single held-out pass order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BASES, checkLedger, decode, encode, encodeVerified, parseStream, sampleBytesLE, sha256Hex } from "../lib/riemann/research/spectral/codec.ts";
import { basisTable, cosQ14, quarterTableSha256 } from "../lib/riemann/research/spectral/cosine.ts";
import { dctSteps, randomSteps, zetaOrdinates, zetaSteps } from "../lib/riemann/research/spectral/ordinates.ts";
import { parseWav, realFiles } from "../lib/riemann/research/spectral/signals.ts";
import { configKey, declaredGrid, runSpectralExperiment } from "../lib/riemann/research/spectral/experiment.ts";
import { SeededRng } from "../lib/riemann/datasets/prng.ts";
import { ZETA_ZERO_ORDINATES } from "../lib/riemann/sources/reference-data.ts";

const SPECTRAL_DIR = fileURLToPath(new URL("../lib/riemann/research/spectral", import.meta.url));
const PROVIDER = fileURLToPath(new URL("../scripts/riemann/providers/spectral-provider.mjs", import.meta.url));
const NODE_FLAGS = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const ORD = zetaOrdinates(32).ordinates;

function paramsFor(basis, k, B, extra = {}) {
  const noK = basis === "none" || basis === "raw-zstd";
  const p = { basis, k: noK ? 0 : k, blockSize: B, precisionBits: 12, zstdLevel: 3, ...extra };
  if (basis === "zeta") p.steps = zetaSteps(k, B, 1, ORD);
  if (basis === "random") p.steps = randomSteps(k, B, 1, "test");
  return p;
}

function inputs() {
  const rng = new SeededRng("test", "spectral-inputs");
  const i16 = (n, f) => Int32Array.from({ length: n }, (_, i) => f(i));
  const rand16 = (n) => i16(n, () => rng.nextInt(65536) - 32768);
  const rand32 = (n) => i16(n, () => (rng.nextU32() | 0));
  const smooth = (n) => i16(n, (i) => Math.round(20000 * Math.sin(i / 37) + 9000 * Math.cos(i / 5.3)));
  return [
    ["empty", "i16", new Int32Array(0)],
    ["single sample", "i16", Int32Array.of(-32768)],
    ["all zero", "i16", new Int32Array(300)],
    ["constant max", "i16", new Int32Array(77).fill(32767)],
    ["constant min", "i16", new Int32Array(77).fill(-32768)],
    ["alternating extremes", "i16", i16(300, (i) => (i % 2 ? 32767 : -32768))],
    ["random int16, block remainder", "i16", rand16(3 * 64 + 17)],
    ["smooth int16, remainder", "i16", smooth(1000)],
    ["random int32", "i32", rand32(500)],
    ["int32 extremes", "i32", i16(130, (i) => (i % 3 === 0 ? 2147483647 : i % 3 === 1 ? -2147483648 : 0))],
    ["smooth int32", "i32", i16(700, (i) => Math.round(1.9e9 * Math.sin(i / 50)))],
  ];
}

test("every predictor reconstructs every edge and random input exactly (SHA-256), at several k and B", () => {
  let cases = 0;
  for (const [name, type, samples] of inputs()) {
    for (const basis of BASES) {
      for (const [k, B] of [[4, 16], [32, 16], [8, 64], [32, 256]]) {
        const r = encodeVerified(samples, type, paramsFor(basis, k, B));
        assert.equal(r.sha256, sha256Hex(sampleBytesLE(samples, type)), `${name} / ${basis} k${k} B${B}`);
        cases++;
      }
    }
  }
  assert.ok(cases >= 11 * 7 * 4);
});

test("encoding is bit-identical when run twice, and decoding is a pure function of the stream", () => {
  const smooth = Int32Array.from({ length: 5000 }, (_, i) => Math.round(15000 * Math.sin(i / 23) + ((i * 7919) % 41) - 20));
  for (const basis of BASES) {
    const a = encode(smooth, "i16", paramsFor(basis, 16, 256));
    const b = encode(smooth, "i16", paramsFor(basis, 16, 256));
    assert.deepEqual(Buffer.from(a.bytes), Buffer.from(b.bytes), `${basis} re-encode differs`);
    assert.deepEqual(Buffer.from(decode(a.bytes).sampleBytes), Buffer.from(decode(b.bytes).sampleBytes));
  }
});

test("the integer cosine table is the pinned finite constant and is accurate to half a Q14 step", () => {
  assert.equal(quarterTableSha256(), "b5a1303cd790ff2040f683370c643fe1a8bdc6e6ef18b0aa475a8851150063da");
  let max = 0;
  for (let a = 0; a < 4294967296; a += 7777777) max = Math.max(max, Math.abs(cosQ14(a) / 16384 - Math.cos((2 * Math.PI * a) / 4294967296)));
  assert.ok(max < 4e-5, `max error ${max}`);
  assert.equal(cosQ14(0), 16384);
  assert.equal(cosQ14(2147483648), -16384);
});

test("the ledger accounts for every byte; a tampered ledger is refused", () => {
  const s = Int32Array.from({ length: 4000 }, (_, i) => Math.round(9000 * Math.sin(i / 11)));
  const r = encode(s, "i16", paramsFor("zeta", 16, 256));
  checkLedger(r.ledger, r.bytes);
  const L = r.ledger;
  assert.equal(L.header + L.framing + L.integrity + L.tables + L.coefficients + L.residuals, r.bytes.length);
  assert.ok(L.coefficients > 0, "coefficients are counted");
  assert.ok(L.tables > 0 && L.tables <= 4 * 16, "zeta carries its 16 stored u32 steps (raw or compressed)");
  assert.throws(() => checkLedger({ ...L, coefficients: 0 }, r.bytes), (e) => e.code === "size_invariant");
  assert.throws(() => checkLedger({ ...L, coefficients: 0, total: L.total - L.coefficients }, r.bytes), (e) => e.code === "size_invariant");
  assert.throws(() => checkLedger({ ...L, tables: 0, residuals: L.residuals + L.tables }, r.bytes), (e) => e.code === "size_invariant");
});

async function importMutatedCodec(from, to) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-spectral-mutant-"));
  copyFileSync(path.join(SPECTRAL_DIR, "cosine.ts"), path.join(dir, "cosine.ts"));
  const src = readFileSync(path.join(SPECTRAL_DIR, "codec.ts"), "utf8");
  assert.ok(src.includes(from), `mutation target not found: ${from}`);
  writeFileSync(path.join(dir, "codec.ts"), src.split(from).join(to));
  return { mod: await import(pathToFileURL(path.join(dir, "codec.ts")).href), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("MUTATION: an encoder that drops the coefficient bytes from its count is caught by the size invariant", async () => {
  const { mod, cleanup } = await importMutatedCodec(
    "    coefficients: secCoefs.payload.length,\n    residuals: secResid.payload.length,\n    total,",
    "    coefficients: 0,\n    residuals: secResid.payload.length,\n    total: total - secCoefs.payload.length,",
  );
  try {
    const s = Int32Array.from({ length: 4000 }, (_, i) => Math.round(9000 * Math.sin(i / 11)));
    const p = paramsFor("dct", 16, 256);
    const r = mod.encode(s, "i16", p);
    // The mutant still restores exactly — restoration alone would NOT catch the missing overhead ...
    assert.deepEqual(Buffer.from(mod.decode(r.bytes).sampleBytes), Buffer.from(sampleBytesLE(s, "i16")));
    assert.ok(r.ledger.total < r.bytes.length, "the mutant under-reports its size");
    // ... the ledger invariant does, both the mutant's own guard and the trusted one.
    assert.throws(() => mod.encodeVerified(s, "i16", p), (e) => e.code === "size_invariant");
    assert.throws(() => checkLedger(r.ledger, r.bytes), (e) => e.code === "size_invariant");
  } finally { cleanup(); }
});

test("the zeta basis is built from the computed ordinates — not the DCT under another name", () => {
  const t = zetaOrdinates(32);
  assert.equal(t.referenceCheck.agree, ZETA_ZERO_ORDINATES.values.length, "computed ordinates must match the published first ten");
  for (const [k, B] of [[4, 256], [16, 1024], [32, 4096]]) {
    const z = zetaSteps(k, B, 1, t.ordinates);
    const d = dctSteps(k, B);
    assert.ok(z.filter((h, i) => h !== d[i]).length >= k - 1, `k${k} B${B}: zeta steps coincide with DCT`);
    assert.ok(!z.includes(0), "zeta has no DC column");
    // proportional to γ_j (up to rounding of the u32 step)
    for (let j = 0; j < k; j++) assert.ok(Math.abs(z[j] / z[k - 1] - t.ordinates[j] / t.ordinates[k - 1]) < 2 / z[k - 1] + 1e-12);
  }
  // the stream really carries those steps, and the decoder's table differs from the DCT's
  const s = Int32Array.from({ length: 2048 }, (_, i) => (i * 37) % 1001 - 500);
  const steps = zetaSteps(16, 1024, 1, t.ordinates);
  const r = encode(s, "i16", paramsFor("zeta", 16, 1024));
  const sec = parseStream(r.bytes).sections[0];
  const raw = sec.flag === 1 ? new Uint8Array(zlib.zstdDecompressSync(sec.payload)) : sec.payload;
  const stored = Array.from({ length: 16 }, (_, j) => raw[4 * j] + 256 * raw[4 * j + 1] + 65536 * raw[4 * j + 2] + 16777216 * raw[4 * j + 3]);
  assert.deepEqual(stored, steps);
  const zt = basisTable(steps.map((h) => ({ h, phase: 0 })), 1024);
  const dt = basisTable(dctSteps(16, 1024).map((h) => ({ h, phase: 0 })), 1024);
  assert.notDeepEqual(Array.from(zt), Array.from(dt));
});

test("the decoder refuses corruption instead of returning wrong samples", () => {
  const s = Int32Array.from({ length: 3000 }, (_, i) => Math.round(8000 * Math.sin(i / 9)));
  const r = encode(s, "i16", paramsFor("lpc", 8, 256));
  const flipped = Uint8Array.from(r.bytes);
  flipped[r.bytes.length - 40] ^= 0x01; // inside the residual section
  assert.throws(() => decode(flipped));
  assert.throws(() => decode(r.bytes.subarray(0, r.bytes.length - 1)), (e) => e.code === "INVALID_PAYLOAD" || e.code === "TRUNCATED_INPUT");
  const badDigest = Uint8Array.from(r.bytes);
  badDigest[r.bytes.length - 1] ^= 0x80;
  assert.throws(() => decode(badDigest), (e) => e.code === "CHECKSUM_MISMATCH");
});

function wav(bits, channels, frames) {
  const width = bits / 8;
  const data = frames * channels * width;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000 * channels * width, 28); b.writeUInt16LE(channels * width, 32); b.writeUInt16LE(bits, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  for (let f = 0; f < frames; f++) for (let c = 0; c < channels; c++) {
    const v = (c === 0 ? 1 : -1) * (f * 101 - 4000);
    const o = 44 + (f * channels + c) * width;
    if (bits === 16) b.writeInt16LE(v, o); else b.writeIntLE(v * 300, o, 3);
  }
  return new Uint8Array(b);
}

test("WAV payloads parse planar, dedupe by content, and split by the frozen sorted-digest rule", () => {
  const p16 = parseWav(wav(16, 2, 50), 1 << 20);
  assert.equal(p16.type, "i16");
  assert.equal(p16.samples.length, 100);
  assert.equal(p16.samples[0], -4000);
  assert.equal(p16.samples[50], 4000); // channel 1 follows channel 0 (planar)
  const p24 = parseWav(wav(24, 1, 40), 1 << 20);
  assert.equal(p24.type, "i32");
  assert.equal(p24.samples[0], -4000 * 300);
  assert.ok("refused" in parseWav(new Uint8Array(64), 100));
  const a = wav(16, 1, 30);
  const b = wav(16, 1, 31);
  const c = wav(16, 1, 32);
  const { files, records } = realFiles([
    { label: "a", provenance: "x", bytes: a },
    { label: "b", provenance: "x", bytes: b },
    { label: "a-copy", provenance: "y", bytes: a },
    { label: "c", provenance: "x", bytes: c },
  ]);
  assert.equal(records.length, 3);
  assert.equal(records.find((r) => r.label === "a").duplicates, 1);
  const order = [...records].sort((x, y) => (x.sha256 < y.sha256 ? -1 : 1));
  assert.deepEqual(order.map((r) => r.split), ["development", "held-out", "development"]);
  assert.ok(files.every((f) => f.origin === "real" && !f.provenance.includes("/home")));
});

test("protocol: development grid first, selection on development only, every held-out cell run exactly once", () => {
  assert.equal(declaredGrid().length, 1 + 3 + 4 * 3 * (3 + 2 * 3));
  const trials = [];
  const s = runSpectralExperiment({ families: ["smooth-walk-i16"], filesPerSplit: 1, onTrial: (t) => trials.push(t) });
  assert.equal(s.outcome, "completed");
  assert.ok(trials.every((t) => t.outcome === "ok" && t.restoredSha256 === t.inputSha256));
  const firstHeld = trials.findIndex((t) => t.phase === "held-out");
  assert.ok(firstHeld > 0 && trials.slice(firstHeld).every((t) => t.phase === "held-out"), "no development trial after the held-out pass");
  const gridKeys = new Set(declaredGrid().map(configKey));
  const held = trials.filter((t) => t.phase === "held-out");
  assert.ok(held.every((t) => gridKeys.has(configKey(t.config))), "held-out ran a configuration outside the declared grid");
  const cells = held.map((t) => `${t.fileId}|${configKey(t.config)}`);
  assert.equal(new Set(cells).size, cells.length, "a held-out cell ran twice");
  for (const basis of BASES) assert.ok(s.selections.some((x) => x.basis === basis), `no selection for ${basis}`);
  // selection used development totals only: recompute from the development trials
  const dev = trials.filter((t) => t.phase === "development");
  const zeta = s.selections.find((x) => x.basis === "zeta");
  const best = Math.min(...dev.filter((t) => t.config.basis === "zeta").map((t) => t.totalBytes));
  assert.equal(zeta.developmentBytes, best);
  const v = s.verdicts[0];
  assert.equal(v.matched.length, 6);
  assert.ok(v.matched.every((m) => m.basis === "none" || m.basis === "raw-zstd" || (m.config.k === v.zetaConfig.k && m.config.blockSize === v.zetaConfig.blockSize)), "matched controls must share zeta's k and B");
  assert.ok(["supported_on_some_families", "not_supported"].includes(s.hypothesisResult));
});

test("provider: refuses descriptors outside the frozen protocol (exit 2)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-spectral-provider-"));
  try {
    const base = { schema: "riemann-spectral-job/v1", runLabel: "t", implementationCommit: null, families: ["noise-i16"], realInputs: null, budget: { maxWallSeconds: 60, maxRssBytes: 256 * 1024 * 1024, maxOutputBytes: 1 << 20 } };
    for (const [name, job] of [
      ["unknown family", { ...base, families: ["not-a-family"] }],
      ["absolute provenance", { ...base, realInputs: [{ file: "a.wav", provenance: "/home/someone/a.wav" }] }],
      ["grid override", { ...base, ks: [64] }],
    ]) {
      const d = path.join(dir, name.replace(/ /g, "-"));
      mkdirSync(d);
      writeFileSync(path.join(d, "spectral.json"), JSON.stringify(job));
      const r = spawnSync(process.execPath, [...NODE_FLAGS, PROVIDER, "--attempt-dir", d], { encoding: "utf8", timeout: 60_000, env: { PATH: process.env.PATH } });
      assert.equal(r.status, 2, `${name}: ${r.stderr}`);
      assert.equal(JSON.parse(readFileSync(path.join(d, "result.json"), "utf8")).code, "SPEC_INVALID");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
