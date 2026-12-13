/**
 * P07-T03/T04 — integer LeGall 5/3 lifting, the finite modular candidate (unit affine maps over Z/2^k) and the
 * sample pipeline: fixed vectors, the documented boundary rule, exact inverses over random inputs, extremes and odd
 * lengths, the unit condition on encode AND decode, and the registry's research-only ids.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  MODULAR_BLOCK_FRAMES,
  ModularParameterError,
  RESEARCH_TRANSFORM_IDS,
  SAMPLE_STAGE_VARIANTS,
  TransformStreamError,
  applyAffine,
  assertUnitMatrix,
  candidateMatrices,
  deltaForward,
  deltaInverse,
  determinantParity,
  forwardSamples,
  inverseMatrix,
  inverseOdd,
  inverseSamples,
  lift53Forward,
  lift53Inverse,
  lift53Level,
  modularSideBytes,
  parseArmId,
  researchTransform,
  unapplyAffine,
  unitAffine,
  wrap,
} from "../lib/riemann/benchmarks/index.ts";
import { PRODUCTION_CODEC_IDS } from "../lib/riemann/contracts.ts";
import { SeededRng } from "../lib/riemann/datasets/index.ts";

const WIDTHS = [2, 3, 4];
const LIMITS = { 2: [-32768, 32767], 3: [-8388608, 8388607], 4: [-2147483648, 2147483647] };

function randomWords(rng, n, width) {
  const [lo, hi] = LIMITS[width];
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const pick = rng.nextInt(8);
    out[i] = pick === 0 ? lo : pick === 1 ? hi : pick === 2 ? 0 : wrap(rng.nextU32() | 0, width);
  }
  return out;
}

test("lifting: the LeGall 5/3 fixed vector and the documented boundary rule", () => {
  const [s, d] = lift53Level(Int32Array.from([1, 2, 3, 4, 5, 6, 7, 8]), 2);
  // d[3] uses x[8] := x[6] (right neighbour equals left); s[0] uses d[-1] := d[0].
  assert.deepEqual([...d], [0, 0, 0, 1]);
  assert.deepEqual([...s], [1, 3, 5, 7]);
  const [s5, d5] = lift53Level(Int32Array.from([10, 0, 10, 0, 10]), 2);
  assert.deepEqual([...d5], [-10, -10]);
  // n odd: the last approximation sample takes d[nd] := d[nd-1].
  assert.deepEqual([...s5], [5, 5, 5]);
  assert.deepEqual([...lift53Level(Int32Array.from([42]), 2)[0]], [42], "n = 1 has no detail");
  assert.deepEqual([...lift53Forward(Int32Array.from([1, 2, 3, 4, 5, 6, 7, 8]), 1, 2)], [1, 3, 5, 7, 0, 0, 0, 1], "Mallat order");
});

test("lifting: exact integer inverse over random words, extremes and every length 0–65, at 1–6 levels and k = 16/24/32", () => {
  const rng = new SeededRng("riemann-test/lifting", "1");
  for (const width of WIDTHS) {
    const [lo, hi] = LIMITS[width];
    const vectors = [
      ...Array.from({ length: 66 }, (_, n) => randomWords(rng, n, width)),
      new Int32Array(37).fill(lo), new Int32Array(38).fill(hi),
      Int32Array.from({ length: 41 }, (_, i) => (i & 1 ? lo : hi)),
      randomWords(rng, 4099, width),
    ];
    for (const x of vectors) {
      for (const levels of [1, 2, 4, 6]) {
        const c = lift53Forward(x, levels, width);
        assert.equal(c.length, x.length);
        for (const v of c) assert.ok(v >= lo && v <= hi, "coefficients stay k-bit words (modular, no expansion)");
        assert.deepEqual(lift53Inverse(c, levels, width), x, `k=${8 * width} n=${x.length} J=${levels}`);
      }
      assert.deepEqual(deltaInverse(deltaForward(x, width), width), x);
    }
  }
  assert.throws(() => lift53Forward(new Int32Array(4), 0, 2), RangeError);
});

test("modular: the unit condition is odd determinant, not nonzero determinant", () => {
  assert.equal(determinantParity([[3]]), 1);
  assert.equal(determinantParity([[2]]), 0);
  assert.equal(determinantParity([[1, 1], [1, -1]]), 0, "det = -2 is nonzero yet not a unit modulo 2^k");
  assert.equal(determinantParity([[1, 0], [-1, 1]]), 1);
  for (const bad of [[[2]], [[0]], [[1, 1], [1, -1]], [[2, 0], [0, 1]], [[1, 1], [1, 1]]]) {
    assert.throws(() => assertUnitMatrix(bad), (e) => e instanceof ModularParameterError && e.reason === "modular_non_unit", JSON.stringify(bad));
    assert.throws(() => unitAffine(bad, new Array(bad.length).fill(0), 2), (e) => e.reason === "modular_non_unit");
  }
  assert.throws(() => inverseOdd(6, 2), (e) => e.reason === "modular_non_unit");
  assert.throws(() => assertUnitMatrix([[1, 0]]), (e) => e.reason === "modular_shape");
  for (const width of WIDTHS) {
    for (const a of [1, 3, 5, 0x7fff, -1, 12345 * 2 + 1]) assert.equal(wrap(Math.imul(a, inverseOdd(a, width)), width), 1);
  }
});

test("modular: x -> 3x + 5 mod 2^16 is a bijection with an exact inverse; x -> 2x + 5 is refused", () => {
  const all = Int32Array.from({ length: 65536 }, (_, i) => i - 32768);
  const ch = [all.slice()];
  const map = unitAffine([[3]], [5], 2);
  applyAffine(ch, 0, all.length, map, 2);
  assert.equal(new Set(ch[0]).size, 65536, "every 16-bit value maps to a distinct value");
  unapplyAffine(ch, 0, all.length, map, 2);
  assert.deepEqual(ch[0], all);
  assert.throws(() => unitAffine([[2]], [5], 2), (e) => e.reason === "modular_non_unit");
});

test("modular: matrix inverses over Z/2^k are exact for random unit matrices", () => {
  const rng = new SeededRng("riemann-test/modular", "1");
  let checked = 0;
  for (let trial = 0; trial < 400; trial++) {
    const c = 1 + rng.nextInt(4);
    const width = WIDTHS[rng.nextInt(3)];
    const m = Array.from({ length: c }, () => Array.from({ length: c }, () => wrap(rng.nextU32() | 0, width)));
    if (determinantParity(m) !== 1) { assert.throws(() => inverseMatrix(m, width)); continue; }
    const inv = inverseMatrix(m, width);
    for (let i = 0; i < c; i++) for (let j = 0; j < c; j++) {
      let s = 0;
      for (let k = 0; k < c; k++) s += Math.imul(m[i][k], inv[k][j]);
      assert.equal(wrap(s, width), i === j ? 1 : 0);
    }
    checked++;
  }
  assert.ok(checked > 50);
  for (const c of [1, 2, 3, 8]) for (const m of candidateMatrices(c)) assertUnitMatrix(m);
});

test("sample pipeline: every stage variant inverts exactly on random, extreme and odd-length streams", () => {
  const rng = new SeededRng("riemann-test/pipeline", "1");
  const streams = [
    new Uint8Array(0), Uint8Array.of(7), rng.fillBytes(new Uint8Array(13)), rng.fillBytes(new Uint8Array(4099)),
    new Uint8Array(4 * MODULAR_BLOCK_FRAMES * 2 + 6).fill(0xff), new Uint8Array(3 * 1000 + 1).fill(0x80),
    rng.fillBytes(new Uint8Array(2 * 2 * MODULAR_BLOCK_FRAMES + 7)),
  ];
  for (const width of WIDTHS) {
    for (const channels of [1, 2, 3, 8]) {
      for (const stages of SAMPLE_STAGE_VARIANTS) {
        const spec = { width, channels, ...stages };
        for (const x of streams) {
          const y = forwardSamples(x, spec);
          const frames = Math.floor(x.length / (width * channels));
          assert.equal(y.length, x.length + (stages.inter === "modmat" ? modularSideBytes(frames, channels, width) : 0), "side information is exactly the declared map bytes");
          assert.deepEqual(inverseSamples(y, spec), x, `${JSON.stringify(spec)} n=${x.length}`);
        }
      }
    }
  }
});

test("sample pipeline: a stored non-unit map or a truncated side block is refused on decode", () => {
  const rng = new SeededRng("riemann-test/pipeline-tamper", "1");
  const x = rng.fillBytes(new Uint8Array(4 * 5000));
  const spec = { width: 2, channels: 2, inter: "modmat", predictor: "delta", levels: 1, layout: "planes" };
  const y = forwardSamples(x, spec);
  const tampered = y.slice();
  // First block's matrix entries start after the 14-byte header: [[2,0],[0,1]] has an even determinant.
  const entries = [2, 0, 0, 1];
  entries.forEach((v, i) => { tampered[14 + 2 * i] = v; tampered[15 + 2 * i] = 0; });
  assert.throws(() => inverseSamples(tampered, spec), (e) => e instanceof TransformStreamError && e.reason === "modular_non_unit");
  assert.throws(() => inverseSamples(y.subarray(0, 10), spec), (e) => e instanceof TransformStreamError);
  const wrongHeader = y.slice();
  wrongHeader[0] = 9;
  assert.throws(() => inverseSamples(wrongHeader, spec), (e) => e.reason === "modular_header");
});

test("registry: every research transform is a research-only arm at each Zstd level, never a v1 codec id", () => {
  assert.equal(new Set(RESEARCH_TRANSFORM_IDS).size, RESEARCH_TRANSFORM_IDS.length);
  for (const id of RESEARCH_TRANSFORM_IDS) {
    assert.ok(id.startsWith("research:") && !PRODUCTION_CODEC_IDS.includes(id), id);
    assert.equal(researchTransform(id).transformId, id);
    for (const level of [1, 3, 9]) assert.equal(parseArmId(`${id}+zstd/v1@${level}`).transformId, id);
  }
  for (const id of ["research:samples.v1/s16c2/none/lift53x4/planes", "research:samples.v1/s32c1/modmat/delta/planes", "research:wav.v1/identity", "research:safetensors.v1/planes", "research:ply.v1/fieldplanes", "research:adaptive.v1/pcm"]) {
    assert.ok(RESEARCH_TRANSFORM_IDS.includes(id), id);
  }
});
