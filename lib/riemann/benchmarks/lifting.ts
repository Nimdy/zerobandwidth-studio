/**
 * P07-T03 — integer LeGall 5/3 lifting (the JPEG 2000 reversible wavelet) with an exact integer inverse.
 * RESEARCH ONLY: an existing method, measured as a reversible preprocessing step before Zstd; never a v1 codec.
 *
 * One level on a signal x[0..n-1] (ns = ceil(n/2) approximation samples s, nd = floor(n/2) details d):
 *   predict  d[i] = wrap( x[2i+1] - floor((x[2i] + x[2i+2]) / 2) )
 *   update   s[i] = wrap( x[2i]   + floor((d[i-1] + d[i] + 2) / 4) )
 * Boundary (whole-sample symmetric extension, documented and tested):
 *   x[n] (needed when n is even, for the last detail) is taken as x[n-2], i.e. the right neighbour equals the left;
 *   d[-1] is taken as d[0]; d[nd] (needed when n is odd, for the last approximation sample) is taken as d[nd-1];
 *   n = 1 has no detail and s = x; n = 0 is empty.
 * Rounding: floor of an exact integer quotient (Math.floor on an exactly representable double), the same on both sides.
 * Overflow: every value is a k-bit word and every lifting step is computed modulo 2^k (`wrap`). Lifting is invertible
 *   under ANY deterministic arithmetic, because each step adds to one sample class a function of the OTHER class only,
 *   and the inverse recomputes that same function from the same values and subtracts it. So the transform maps k-bit
 *   words to k-bit words with no expansion and no clipping, and the inverse restores every bit.
 * Levels: the transform recurses on the approximation band J times (or until fewer than two samples remain). The
 *   output is in Mallat order: [s_J, d_J, d_(J-1), ..., d_1], the same length as the input.
 */
import { wrap, type WordWidth } from "./words.ts";

function predictor(x: Int32Array, n: number, i: number): number {
  const left = x[2 * i];
  const right = 2 * i + 2 < n ? x[2 * i + 2] : left;
  return Math.floor((left + right) / 2);
}

function updater(d: Int32Array, nd: number, i: number): number {
  const dl = i > 0 ? d[i - 1] : d[0];
  const dr = i < nd ? d[i] : d[nd - 1];
  return Math.floor((dl + dr + 2) / 4);
}

/** One forward level: returns [s, d]. */
export function lift53Level(x: Int32Array, width: WordWidth): [Int32Array, Int32Array] {
  const n = x.length;
  const nd = n >> 1;
  const ns = n - nd;
  const d = new Int32Array(nd);
  const s = new Int32Array(ns);
  for (let i = 0; i < nd; i++) d[i] = wrap(x[2 * i + 1] - predictor(x, n, i), width);
  for (let i = 0; i < ns; i++) s[i] = nd === 0 ? x[2 * i] : wrap(x[2 * i] + updater(d, nd, i), width);
  return [s, d];
}

/** One inverse level from s (ceil(n/2)) and d (floor(n/2)) back to x (n). */
export function unlift53Level(s: Int32Array, d: Int32Array, width: WordWidth): Int32Array {
  const nd = d.length;
  const ns = s.length;
  if (ns !== nd && ns !== nd + 1) throw new RangeError("lifting bands have inconsistent lengths");
  const n = ns + nd;
  const x = new Int32Array(n);
  for (let i = 0; i < ns; i++) x[2 * i] = nd === 0 ? s[i] : wrap(s[i] - updater(d, nd, i), width);
  for (let i = 0; i < nd; i++) x[2 * i + 1] = wrap(d[i] + predictor(x, n, i), width);
  return x;
}

/** Lengths of the approximation band at each level: [n, ceil(n/2), ...], stopping before a band shorter than 2. */
function bandLengths(n: number, levels: number): number[] {
  const lengths = [n];
  while (lengths.length <= levels && lengths[lengths.length - 1] >= 2) lengths.push(Math.ceil(lengths[lengths.length - 1] / 2));
  return lengths;
}

/** J-level forward transform in Mallat order; output length equals input length. */
export function lift53Forward(x: Int32Array, levels: number, width: WordWidth): Int32Array {
  if (!Number.isInteger(levels) || levels < 1 || levels > 16) throw new RangeError("lifting levels must be 1–16");
  const out = new Int32Array(x.length);
  let current: Int32Array = x;
  const lengths = bandLengths(x.length, levels);
  for (let l = 1; l < lengths.length; l++) {
    const [s, d] = lift53Level(current, width);
    out.set(d, lengths[l]);
    current = s;
  }
  out.set(current, 0);
  return out;
}

/** Exact inverse of lift53Forward. */
export function lift53Inverse(c: Int32Array, levels: number, width: WordWidth): Int32Array {
  if (!Number.isInteger(levels) || levels < 1 || levels > 16) throw new RangeError("lifting levels must be 1–16");
  const lengths = bandLengths(c.length, levels);
  let current: Int32Array = c.slice(0, lengths[lengths.length - 1]);
  for (let l = lengths.length - 1; l >= 1; l--) {
    const d = c.subarray(lengths[l], lengths[l - 1]);
    current = unlift53Level(current, d, width);
  }
  return lengths.length === 1 ? c.slice() : current;
}

/** Per-channel modular first difference (the matched "simpler predictor" control for lifting). */
export function deltaForward(x: Int32Array, width: WordWidth): Int32Array {
  const out = new Int32Array(x.length);
  for (let i = x.length - 1; i >= 1; i--) out[i] = wrap(x[i] - x[i - 1], width);
  if (x.length > 0) out[0] = x[0];
  return out;
}

export function deltaInverse(r: Int32Array, width: WordWidth): Int32Array {
  const out = new Int32Array(r.length);
  if (r.length > 0) out[0] = r[0];
  for (let i = 1; i < r.length; i++) out[i] = wrap(r[i] + out[i - 1], width);
  return out;
}
