/**
 * Zeros of ζ on the critical line, located as sign changes of Hardy's Z(t), refined, separated, and COUNTED against
 * the Riemann–von Mangoldt formula
 *
 *     N(T) = θ(T)/π + 1 + S(T),   S(T) = (1/π)·arg ζ(½ + iT)
 *
 * where arg is taken by continuous variation from 2 to 2 + iT (on which Re ζ > 0, so that leg is the principal
 * value) and then horizontally to ½ + iT. N(T) counts ALL zeros with 0 < Im ρ ≤ T in the critical strip, on the line
 * or not; the sign changes count only odd-order zeros ON the line. So "found = N(T)" says every zero up to T was
 * located on the line, and "found < N(T)" is a mismatch that is REPORTED, never adjusted (a missed close pair or a
 * non-separated zero shows up exactly here).
 *
 * Precision policy: a zero's interval [lo, hi] is "separated" when Z(lo) and Z(hi) have opposite signs and both
 * exceed their per-evaluation error estimate (truncation bound + rounding estimate). This is careful floating-point
 * numerics, not interval arithmetic: the rounding term is an estimate and Math.cos/log are faithfully rounded at best.
 * The horizontal argument tracking samples adaptively (|Δarg| < π/4 per step); it is not Backlund's certified count.
 */
import { performance } from "node:perf_hooks";

import { hardyZ, hardyZIndependent, type HardyEval } from "./hardy.ts";
import { theta, thetaPrimeApprox } from "./theta.ts";
import { zetaEM } from "./euler-maclaurin.ts";

const ULP = Math.pow(2, -52);

// -- Gram points ------------------------------------------------------------------------------------------------

/** Gram points g_n (θ(g_n) = nπ) for n = −1, 0, 1, … on the increasing branch t > 7. Cached, computed in order. */
const gramCache: number[] = []; // gramCache[i] = g_{i−1}

function solveGram(n: number, guess: number): number {
  let g = guess;
  for (let i = 0; i < 60; i++) {
    const f = theta(g).theta - n * Math.PI;
    const d = Math.max(thetaPrimeApprox(g), 0.05);
    const next = g - f / d;
    if (Math.abs(next - g) <= 4 * ULP * Math.abs(g)) return next;
    g = next;
  }
  return g;
}

export function gramPoint(n: number): number {
  if (!Number.isInteger(n) || n < -1) throw new RangeError("Gram index must be an integer ≥ −1");
  while (gramCache.length <= n + 1) {
    const i = gramCache.length - 1; // index of the next Gram point
    if (i === -1) {
      // bisection for θ(t) = −π on [7, 20] (θ is increasing there)
      let lo = 7;
      let hi = 20;
      for (let k = 0; k < 200; k++) {
        const mid = (lo + hi) / 2;
        if (theta(mid).theta < -Math.PI) lo = mid; else hi = mid;
      }
      gramCache.push(solveGram(-1, (lo + hi) / 2));
    } else {
      const prev = gramCache[gramCache.length - 1];
      gramCache.push(solveGram(i, prev + Math.PI / Math.max(thetaPrimeApprox(prev), 0.05)));
    }
  }
  return gramCache[n + 1];
}

// -- N(T) by the argument principle -------------------------------------------------------------------------------

export interface CountResult {
  T: number;
  /** θ(T)/π + 1 + S(T) before rounding. */
  raw: number;
  /** Nearest integer to raw. */
  N: number;
  S: number;
  distanceToInteger: number;
  samples: number;
  /** True when step halving hit its floor or the result is not within 0.05 of an integer: N must not be trusted. */
  unresolved: boolean;
}

export function countZerosUpTo(T: number): CountResult {
  if (!(T >= 1) || !Number.isFinite(T)) throw new RangeError("countZerosUpTo needs T ≥ 1");
  let sigma = 2;
  let v = zetaEM(sigma, T);
  let arg = Math.atan2(v.im, v.re); // principal: Re ζ(2 + iT) > 0
  let h = 0.05;
  let samples = 1;
  let unresolved = false;
  while (sigma > 0.5) {
    const next = Math.max(0.5, sigma - h);
    const w = zetaEM(next, T);
    samples++;
    let d = Math.atan2(w.im, w.re) - Math.atan2(v.im, v.re);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d <= -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) > Math.PI / 4) {
      if (h < 1e-9) { unresolved = true; arg += d; sigma = next; v = w; continue; }
      h /= 2;
      continue;
    }
    arg += d;
    sigma = next;
    v = w;
    if (Math.abs(d) < Math.PI / 16) h = Math.min(0.1, h * 1.5);
  }
  const S = arg / Math.PI;
  const raw = theta(T).theta / Math.PI + 1 + S;
  const N = Math.round(raw);
  const distanceToInteger = Math.abs(raw - N);
  if (distanceToInteger > 0.05) unresolved = true;
  return { T, raw, N, S, distanceToInteger, samples, unresolved };
}

// -- zero location ---------------------------------------------------------------------------------------------

export interface ZeroRecord {
  /** 1-based index n of ρ_n = ½ + iγ_n among zeros with positive ordinate (offset taken from N(t0)). */
  index: number;
  t: number;
  lo: number;
  hi: number;
  /** Half the interval width. */
  uncertainty: number;
  method: HardyEval["method"];
  zLo: number;
  zHi: number;
  errLo: number;
  errHi: number;
  /** Opposite signs at lo and hi, each larger in magnitude than its error estimate. */
  separated: boolean;
  /** Gram's law check: does the zero lie in [g_{n−2}, g_{n−1})? (A failure is normal, e.g. first at n = 127.) */
  gram: { lower: number; upper: number; inInterval: boolean };
  /** Independent Euler–Maclaurin re-evaluation of the separating signs (only for Riemann–Siegel zeros). */
  independentCheck: "agree" | "disagree" | "inconclusive" | "same-method";
}

export interface CountCheck {
  T: number;
  formula: CountResult;
  found: number;
  mismatch: number; // formula.N − found
}

export interface ZeroSearchOptions {
  t0: number;
  t1: number;
  /** Grid points per Gram interval (default 16). */
  gridPerGram?: number;
  /** Stop after this many zeros (the search continues to one more to place the final count check). */
  maxZeros?: number;
  /** Extra count-check heights (each is moved to the midpoint of the zero gap it falls in). */
  checkHeights?: number[];
  /** Also place a count check after every `checkEvery` zeros (default 100). */
  checkEvery?: number;
  /** Re-evaluate Riemann–Siegel separations with Euler–Maclaurin (default true). */
  independentCheck?: boolean;
  /** performance.now() deadline in ms. */
  deadlineMs?: number;
}

export interface ZeroSearchResult {
  t0: number;
  t1: number;
  indexOffset: CountResult;
  zeros: ZeroRecord[];
  checks: CountCheck[];
  mismatches: CountCheck[];
  unseparated: number;
  gramFailures: number;
  independentDisagreements: number;
  evaluations: number;
  stoppedBy: "range_end" | "max_zeros" | "deadline";
  timing: { searchMs: number; countMs: number; independentMs: number; totalMs: number };
}

function sgn(x: number): number {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}

export function findZeros(opts: ZeroSearchOptions): ZeroSearchResult {
  const tStart = performance.now();
  const t0 = opts.t0;
  const t1 = opts.t1;
  if (!(t0 >= 10) || !(t1 > t0) || !Number.isFinite(t1)) throw new RangeError("findZeros needs 10 ≤ t0 < t1 < ∞");
  const G = opts.gridPerGram ?? 16;
  if (!Number.isInteger(G) || G < 2 || G > 1024) throw new RangeError("gridPerGram 2..1024");
  const maxZeros = opts.maxZeros ?? Infinity;
  const checkEvery = opts.checkEvery ?? 100;
  const wantIndependent = opts.independentCheck ?? true;
  let evaluations = 0;
  const Z = (t: number): HardyEval => { evaluations++; return hardyZ(t); };

  const cStart = performance.now();
  const indexOffset = countZerosUpTo(t0);
  let countMs = performance.now() - cStart;

  const raw: Array<{ t: number; lo: number; hi: number; L: HardyEval; R: HardyEval; separated: boolean }> = [];
  let stoppedBy: ZeroSearchResult["stoppedBy"] = "range_end";
  let t = t0;
  let prev = Z(t);
  while (t < t1) {
    if (opts.deadlineMs !== undefined && performance.now() > opts.deadlineMs) { stoppedBy = "deadline"; break; }
    if (raw.length > maxZeros) { stoppedBy = "max_zeros"; break; }
    const step = Math.PI / (G * Math.max(thetaPrimeApprox(t), 0.1));
    const tn = Math.min(t + step, t1);
    const cur = Z(tn);
    if (sgn(prev.z) !== 0 && sgn(cur.z) !== 0 && sgn(prev.z) !== sgn(cur.z)) {
      raw.push(refine(t, tn, prev, cur, Z));
    }
    t = tn;
    prev = cur.z === 0 ? Z(tn + 1e-9 * tn) : cur;
  }
  const searchMs = performance.now() - tStart - countMs;

  // index, Gram placement
  const zeros: ZeroRecord[] = [];
  let gramFailures = 0;
  const offset = indexOffset.N;
  const keep = Math.min(raw.length, Number.isFinite(maxZeros) ? maxZeros : raw.length);
  for (let i = 0; i < keep; i++) {
    const r = raw[i];
    const n = offset + i + 1;
    let lower = NaN;
    let upper = NaN;
    let inInterval = false;
    if (n - 2 >= -1) {
      lower = gramPoint(n - 2);
      upper = gramPoint(n - 1);
      inInterval = r.lo >= lower && r.hi < upper;
    }
    if (!inInterval) gramFailures++;
    zeros.push({
      index: n,
      t: (r.lo + r.hi) / 2,
      lo: r.lo,
      hi: r.hi,
      uncertainty: (r.hi - r.lo) / 2,
      method: r.L.method,
      zLo: r.L.z,
      zHi: r.R.z,
      errLo: r.L.errorEstimate,
      errHi: r.R.errorEstimate,
      separated: r.separated,
      gram: { lower, upper, inInterval },
      independentCheck: "same-method",
    });
  }

  // independent re-evaluation of Riemann–Siegel separations
  const iStart = performance.now();
  let independentDisagreements = 0;
  if (wantIndependent) {
    for (const z of zeros) {
      if (z.method !== "riemann-siegel") continue;
      const L = hardyZIndependent(z.lo);
      const R = hardyZIndependent(z.hi);
      if (Math.abs(L.z) <= L.errorEstimate || Math.abs(R.z) <= R.errorEstimate) z.independentCheck = "inconclusive";
      else if (sgn(L.z) === sgn(z.zLo) && sgn(R.z) === sgn(z.zHi)) z.independentCheck = "agree";
      else { z.independentCheck = "disagree"; independentDisagreements++; }
    }
  }
  const independentMs = performance.now() - iStart;

  // count checks at midpoints of zero gaps
  const c2 = performance.now();
  const heights = new Set<number>();
  const midAfter = (i: number) => (raw[i].hi + raw[i + 1].lo) / 2; // between raw zero i and i+1 (0-based)
  for (let i = checkEvery - 1; i + 1 < raw.length && i < keep; i += checkEvery) heights.add(midAfter(i));
  if (keep >= 1 && raw.length > keep) heights.add(midAfter(keep - 1));
  for (const h of opts.checkHeights ?? []) {
    if (!(h > t0 && h < t)) continue;
    let j = 0;
    while (j < raw.length && raw[j].hi < h) j++;
    // h lies between raw[j−1] and raw[j]; snap to that gap's midpoint unless h is already clear of both zeros
    const clear = (j === 0 || h - raw[j - 1].hi > 1e-3) && (j === raw.length || raw[j].lo - h > 1e-3);
    heights.add(clear ? h : j > 0 && j < raw.length ? midAfter(j - 1) : h);
  }
  const checks: CountCheck[] = [];
  for (const T of [...heights].sort((a, b) => a - b)) {
    const formula = countZerosUpTo(T);
    const found = offset + raw.filter((r) => r.hi < T).length;
    checks.push({ T, formula, found, mismatch: formula.N - found });
  }
  countMs += performance.now() - c2;
  const mismatches = checks.filter((c) => c.mismatch !== 0 || c.formula.unresolved);
  return {
    t0,
    t1,
    indexOffset,
    zeros,
    checks,
    mismatches,
    unseparated: zeros.filter((z) => !z.separated).length,
    gramFailures,
    independentDisagreements,
    evaluations,
    stoppedBy,
    timing: { searchMs, countMs, independentMs, totalMs: performance.now() - tStart },
  };
}

/**
 * Refine a sign change in [a, b] (Illinois regula falsi with a bisection safeguard) to a few ulps, then widen a
 * symmetric interval around the estimate until both ends have a sign that exceeds the error estimate. Exported for
 * the atlas's Hardy Z scan (research/atlas/hardy-scan.ts), which refines its sample brackets with the same routine.
 */
export function refine(a: number, b: number, A: HardyEval, B: HardyEval, Z: (t: number) => HardyEval) {
  const a0 = a;
  const b0 = b;
  let fa = A.z;
  let fb = B.z;
  let side = 0;
  for (let it = 0; it < 200 && b - a > 4 * ULP * b; it++) {
    let x = (a * fb - b * fa) / (fb - fa);
    if (!(x > a && x < b) || it % 8 === 7) x = (a + b) / 2;
    const fx = Z(x).z;
    if (fx === 0) { a = x; b = x; break; }
    if (sgn(fx) === sgn(fa)) {
      a = x; fa = fx;
      if (side === -1) fb /= 2;
      side = -1;
    } else {
      b = x; fb = fx;
      if (side === 1) fa /= 2;
      side = 1;
    }
  }
  const x = (a + b) / 2;
  const slope = Math.max(Math.abs(B.z - A.z) / (b0 - a0), 1e-12);
  const e = Z(x).errorEstimate;
  let delta = Math.max((2 * e) / slope, 8 * ULP * x);
  for (let k = 0; k < 60; k++) {
    const lo = Math.max(a0, x - delta);
    const hi = Math.min(b0, x + delta);
    const L = lo === a0 ? A : Z(lo);
    const R = hi === b0 ? B : Z(hi);
    const ok = sgn(L.z) !== 0 && sgn(R.z) !== 0 && sgn(L.z) !== sgn(R.z) && Math.abs(L.z) > L.errorEstimate && Math.abs(R.z) > R.errorEstimate;
    if (ok) return { t: x, lo, hi, L, R, separated: true };
    if (lo === a0 && hi === b0) return { t: x, lo, hi, L, R, separated: false };
    delta *= 2;
  }
  return { t: x, lo: a0, hi: b0, L: A, R: B, separated: false };
}
