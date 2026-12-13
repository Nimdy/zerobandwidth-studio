/**
 * Exact integer cosine for the H-SPEC-1 decoder (P09-T03). No Math.cos anywhere in the decode path.
 *
 *  - Angles are unsigned 32-bit fractions of a full turn (a = 2^32 is one turn).
 *  - A quarter-wave table QUARTER[m] = round(cos(π/2 · m/1024) · 2^30), m = 0..1024, is generated ONCE by exact BigInt
 *    fixed-point arithmetic (320-bit Taylor series, round half away from zero) — bit-identical on every engine.
 *  - cosQ14(a) interpolates linearly between table entries in exact integer arithmetic (every intermediate is an
 *    integer below 2^42, so IEEE doubles represent it exactly), folds the quadrant, and rounds to Q14
 *    (an integer in [−16384, 16384]). Max error against the true cosine ≈ 3·10⁻⁷ + ½·2⁻¹⁴.
 *  - A basis column is (h, φ): Φ(i) = cosQ14(h·(2i+1) + φ mod 2^32), i.e. cos(2π·(h·(i + ½)·2 + φ)/2^32). With
 *    h < 2^32 and 2i+1 < 2^14 the product is below 2^46: exact.
 *
 * Self-contained (no imports outside node built-ins) so mutation tests can copy it.
 */
import { createHash } from "node:crypto";

export const LUT_BITS = 10; // 1024 intervals per quarter turn
export const LUT_SCALE_BITS = 30;
export const Q14 = 16384;
const TWO32 = 4294967296;
const QUARTER_TURN = 1073741824; // 2^30
const FRAC = 1048576; // 2^20: 2^30 / 2^LUT_BITS

let quarter: number[] | null = null;

function generateQuarter(): number[] {
  const bits = 320;
  const one = BigInt(1) << BigInt(bits);
  const B0 = BigInt(0);
  // π by Machin.
  const atanInv = (x: number): bigint => {
    const xx = BigInt(x * x);
    let term = one / BigInt(x);
    let sum = term;
    for (let k = 1; term !== B0; k++) {
      term = term / xx;
      const t = term / BigInt(2 * k + 1);
      sum = k % 2 === 1 ? sum - t : sum + t;
    }
    return sum;
  };
  const pi = BigInt(16) * atanInv(5) - BigInt(4) * atanInv(239);
  const out: number[] = [];
  const shift = BigInt(bits);
  for (let m = 0; m <= 1024; m++) {
    const x = (pi * BigInt(m)) / BigInt(2048); // π/2 · m/1024
    const x2 = (x * x) >> shift;
    let c = one;
    let term = one;
    for (let n = 1; n < 200; n++) {
      term = -((term * x2) >> shift) / BigInt((2 * n - 1) * (2 * n));
      if (term === B0) break;
      c += term;
    }
    // round(c · 2^30): c is ≥ 0 on [0, π/2] up to the last-place error of the series (≪ 2^-280).
    const scaled = c << BigInt(LUT_SCALE_BITS);
    const half = one >> BigInt(1);
    const v = scaled >= B0 ? (scaled + half) >> shift : -((-scaled + half) >> shift);
    out.push(Number(v));
  }
  return out;
}

export function quarterTable(): readonly number[] {
  if (!quarter) quarter = generateQuarter();
  return quarter;
}

/** SHA-256 of the quarter table as 1025 little-endian int32 values (the decoder's actual finite constant). */
export function quarterTableSha256(): string {
  const t = quarterTable();
  const buf = Buffer.alloc(t.length * 4);
  for (let i = 0; i < t.length; i++) buf.writeInt32LE(t[i], i * 4);
  return createHash("sha256").update(buf).digest("hex");
}

/** cos over [0, quarter turn] for u in [0, 2^30], Q30 result, exact integer interpolation. */
function cosQuarter(L: readonly number[], u: number): number {
  const idx = Math.floor(u / FRAC);
  if (idx >= 1024) return L[1024];
  const frac = u - idx * FRAC;
  return L[idx] + Math.floor(((L[idx + 1] - L[idx]) * frac + FRAC / 2) / FRAC);
}

/** Integer cosine of a 32-bit turn fraction, Q14. */
export function cosQ14(a: number): number {
  const L = quarterTable();
  const quadrant = Math.floor(a / QUARTER_TURN);
  const w = a - quadrant * QUARTER_TURN;
  let v: number;
  switch (quadrant) {
    case 0: v = cosQuarter(L, w); break;
    case 1: v = -cosQuarter(L, QUARTER_TURN - w); break;
    case 2: v = -cosQuarter(L, w); break;
    case 3: v = cosQuarter(L, QUARTER_TURN - w); break;
    default: throw new RangeError("cosQ14: angle outside [0, 2^32)");
  }
  return Math.floor((v + 32768) / 65536);
}

/** Reduce an exact non-negative integer below 2^53 modulo 2^32. */
export function mod2p32(x: number): number {
  return x - Math.floor(x / TWO32) * TWO32;
}

export interface Column {
  /** Half-sample angle step, a 32-bit turn fraction (u32). */
  h: number;
  /** Phase offset, a 32-bit turn fraction (u32). */
  phase: number;
}

/** Integer basis table, row-major by column: table[c·n + i] = cosQ14(h_c·(2i+1) + φ_c mod 2^32), i < n. */
export function basisTable(columns: readonly Column[], n: number): Int32Array {
  if (!Number.isInteger(n) || n < 0 || n > 16384) throw new RangeError("basisTable: n out of range");
  const out = new Int32Array(columns.length * n);
  for (let c = 0; c < columns.length; c++) {
    const { h, phase } = columns[c];
    if (!Number.isInteger(h) || h < 0 || h >= TWO32 || !Number.isInteger(phase) || phase < 0 || phase >= TWO32) {
      throw new RangeError("basisTable: column angle out of u32 range");
    }
    for (let i = 0; i < n; i++) out[c * n + i] = cosQ14(mod2p32(h * (2 * i + 1) + phase));
  }
  return out;
}
