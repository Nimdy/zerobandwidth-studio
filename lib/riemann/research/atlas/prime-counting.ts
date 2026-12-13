/**
 * The atlas's PRIME-COUNTING layer at log-spaced integers 2 ≤ x ≤ xMax ≤ 10^9:
 *
 *  - π(x) EXACT and ψ(x) as a CERTIFIED enclosure [psiLo, psiHi], both from one pass of the existing segmented
 *    prime-power sweep (arith/psi.ts `sweepPsi`, 64-bit dyadic intervals with directed rounding); the enclosure is
 *    converted to doubles OUTWARD (lo rounded down, hi rounded up), so the double interval still contains ψ(x).
 *  - The Schoenfeld band [x − B(x), x + B(x)], B(x) = √x·ln²x/(8π), for x ≥ 73.2 (else null), from the existing
 *    enclosure of B (arith/schoenfeld.ts `schoenfeldBound`, upper end), converted outward. The band is the THEOREM's
 *    statement (externally reported, not locally verified); whether it contains the ψ enclosure is MEASURED per row
 *    (`schoenfeld`: contained | violated | indeterminate | out_of_scope), never assumed.
 *  - li(x) and Riemann's R(x) as double-precision APPROXIMATIONS with a stated error estimate each:
 *      li(x) = γ + ln ln x + √x · Σ_{n≥1} (−1)^{n−1} (ln x)^n / (n!·2^{n−1}) · Σ_{k=0}^{⌊(n−1)/2⌋} 1/(2k+1)
 *        (Ramanujan's series; DLMF 6.12-style statement restated from memory — unverified citation). Summed until
 *        n > ln x and the term is below 1e-18 of the sum; the series alternates with decreasing magnitude there, so the
 *        truncation bound is the first omitted term; the rounding estimate is 4·n·ε·√x·Σ|terms|.
 *      R(x) = 1 + Σ_{k≥1} (ln x)^k / (k·k!·ζ(k+1))  (Gram's series; restated from memory — unverified citation), all
 *        terms positive. ζ(2..4) from the package's Euler–Maclaurin evaluator; ζ(n ≥ 5) from Σ_{m<100} m^{−n} plus
 *        the Euler–Maclaurin tail M^{1−n}/(n−1) + M^{−n}/2 + n·M^{−n−1}/12. The term ratio is at most
 *        ζ(2)·ln x/(k+1) (ζ(k+1)/ζ(k+2) ≤ ζ(2)), so once that ratio r < 1 the tail is ≤ t_k·r/(1−r).
 *    Both are ESTIMATES in floating point (Math.log/exp/sqrt faithfully rounded at best), not enclosures.
 */
import { performance } from "node:perf_hooks";

import { sweepPsi } from "../arith/psi.ts";
import { checkEnclosure, inScope, schoenfeldBound } from "../arith/schoenfeld.ts";
import { fromInteger, type Interval } from "../arith/interval.ts";
import { zetaEM } from "../zeta/euler-maclaurin.ts";

export const PRIME_COUNTING_LIMITS = { xMin: 100, xMax: 1_000_000_000, minSamples: 32, maxSamples: 2000 } as const;

const EPS = Math.pow(2, -52);
const EULER_GAMMA = 0.5772156649015329;

// -- outward double conversion of dyadic values ------------------------------------------------------------------

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
function nextUp(x: number): number {
  if (Number.isNaN(x) || x === Infinity) return x;
  if (x === 0) return Number.MIN_VALUE;
  f64[0] = x;
  u64[0] = x > 0 ? u64[0] + BigInt(1) : u64[0] - BigInt(1);
  return f64[0];
}
function nextDown(x: number): number { return -nextUp(-x); }

/** v·2^−prec rounded toward −∞ ("down") or +∞ ("up") to a double. */
export function dyadicToDouble(v: bigint, prec: number, dir: "down" | "up"): number {
  const n = Number(v);
  const exact = BigInt(n); // n is an integer-valued double; BigInt(n) is its exact value
  let m = n;
  if (dir === "down" && exact > v) m = nextDown(n);
  if (dir === "up" && exact < v) m = nextUp(n);
  // Scaling by a power of two is exact for these magnitudes (no subnormals: |ψ(x)|, B(x) ≥ 2^−64 or exactly 0).
  return m * Math.pow(2, -prec);
}

// -- sample points -----------------------------------------------------------------------------------------------

/** `samples` log-spaced integers from 2 to xMax (both included), deduplicated, ascending. */
export function logSpacedPoints(xMax: number, samples: number): number[] {
  const lo = Math.log(2);
  const hi = Math.log(xMax);
  const set = new Set<number>();
  for (let i = 0; i < samples; i++) {
    const x = i === 0 ? 2 : i === samples - 1 ? xMax : Math.round(Math.exp(lo + ((hi - lo) * i) / (samples - 1)));
    set.add(Math.min(xMax, Math.max(2, x)));
  }
  return [...set].sort((a, b) => a - b);
}

// -- li(x), R(x) --------------------------------------------------------------------------------------------------

export interface Approximation { value: number; truncationBound: number; roundingEstimate: number; terms: number }

export function logarithmicIntegral(x: number): Approximation {
  if (!(x > 1) || !Number.isFinite(x)) throw new RangeError("li(x) here needs a finite x > 1");
  const L = Math.log(x);
  let sum = 0;
  let abs = 0;
  let p = 1; // L^n / (n! · 2^{n−1}) built iteratively
  let inner = 0; // Σ_{k=0}^{⌊(n−1)/2⌋} 1/(2k+1)
  let n = 0;
  let next = 0;
  for (n = 1; n <= 400; n++) {
    p = n === 1 ? L : (p * L) / (2 * n);
    if ((n - 1) % 2 === 0) inner += 1 / (n); // adds 1/(2k+1) with 2k+1 = n when n is odd
    const term = (n % 2 === 1 ? 1 : -1) * p * inner;
    sum += term;
    abs += Math.abs(term);
    if (n > L && Math.abs(term) < 1e-18 * Math.abs(sum)) {
      const pn = (p * L) / (2 * (n + 1));
      const innerNext = n % 2 === 0 ? inner + 1 / (n + 1) : inner;
      next = Math.abs(pn * innerNext);
      break;
    }
  }
  const s = Math.sqrt(x);
  const value = EULER_GAMMA + Math.log(L) + s * sum;
  return { value, truncationBound: s * next, roundingEstimate: 4 * n * EPS * (s * abs + Math.abs(Math.log(L)) + EULER_GAMMA), terms: n };
}

let zetaCache: number[] | null = null;
/** ζ(n) for n = 2..ZMAX as doubles (index n). */
function zetaIntegers(): number[] {
  if (zetaCache) return zetaCache;
  const out: number[] = [NaN, NaN];
  for (let n = 2; n <= 4; n++) out.push(zetaEM(n, 0).re);
  const M = 100;
  for (let n = 5; n <= 600; n++) {
    let s = 0;
    for (let m = M - 1; m >= 1; m--) s += Math.pow(m, -n);
    s += Math.pow(M, 1 - n) / (n - 1) + Math.pow(M, -n) / 2 + (n * Math.pow(M, -n - 1)) / 12;
    out.push(s);
  }
  zetaCache = out;
  return out;
}

export function riemannR(x: number): Approximation {
  if (!(x > 1) || !Number.isFinite(x)) throw new RangeError("R(x) here needs a finite x > 1");
  const z = zetaIntegers();
  const L = Math.log(x);
  const ZETA2 = z[2];
  let sum = 1;
  let p = 1; // L^k / k!
  let k = 0;
  let bound = Infinity;
  for (k = 1; k < z.length - 1; k++) {
    p = (p * L) / k;
    const term = p / (k * z[k + 1]);
    sum += term;
    const r = (ZETA2 * L) / (k + 1);
    if (r < 1 && term < 1e-18 * sum) { bound = (term * r) / (1 - r); break; }
  }
  return { value: sum, truncationBound: bound, roundingEstimate: 4 * (k + 1) * EPS * sum, terms: k };
}

// -- the sweep ----------------------------------------------------------------------------------------------------

export type SchoenfeldVerdict = "contained" | "violated" | "indeterminate" | "out_of_scope";

export interface PrimeCountRow {
  index: number;
  x: number;
  pi: number;
  li: number;
  liErr: number;
  r: number;
  rErr: number;
  psiLo: number;
  psiHi: number;
  bandLo: number | null;
  bandHi: number | null;
  piMinusLi: number;
  piMinusR: number;
  schoenfeld: SchoenfeldVerdict;
}

export function primeCountingRequestProblem(xMax: unknown, samples: unknown): string | null {
  if (!Number.isSafeInteger(xMax) || (xMax as number) < PRIME_COUNTING_LIMITS.xMin || (xMax as number) > PRIME_COUNTING_LIMITS.xMax) return "x_max";
  if (!Number.isInteger(samples) || (samples as number) < PRIME_COUNTING_LIMITS.minSamples || (samples as number) > PRIME_COUNTING_LIMITS.maxSamples) return "samples";
  return null;
}

const PREC = 64;

function rowAt(index: number, x: number, pi: number, psi: Interval): PrimeCountRow {
  const li = logarithmicIntegral(x);
  const r = riemannR(x);
  const psiLo = dyadicToDouble(psi.lo, psi.prec, "down");
  const psiHi = dyadicToDouble(psi.hi, psi.prec, "up");
  let bandLo: number | null = null;
  let bandHi: number | null = null;
  let schoenfeld: SchoenfeldVerdict = "out_of_scope";
  if (inScope(BigInt(x), BigInt(1))) {
    const B = schoenfeldBound(x, 1, PREC);
    const X = fromInteger(x, PREC).lo;
    bandLo = dyadicToDouble(X - B.hi, PREC, "down");
    bandHi = dyadicToDouble(X + B.hi, PREC, "up");
    schoenfeld = checkEnclosure(x, { prec: PREC, psi }).verdict;
  }
  return {
    index, x, pi, li: li.value, liErr: li.truncationBound + li.roundingEstimate, r: r.value, rErr: r.truncationBound + r.roundingEstimate,
    psiLo, psiHi, bandLo, bandHi, piMinusLi: pi - li.value, piMinusR: pi - r.value, schoenfeld,
  };
}

export interface PrimeCountingResult {
  rows: PrimeCountRow[];
  points: number;
  reached: number;
  stoppedBy: "range_end" | "deadline";
  logEvaluations: number;
  timing: { sweepMs: number; rowMs: number };
}

export function sweepPrimeCounts(input: { xMax: number; samples: number; deadlineMs?: number; onProgress?: (done: number) => void }): PrimeCountingResult {
  const problem = primeCountingRequestProblem(input.xMax, input.samples);
  if (problem) throw new RangeError(`sweepPrimeCounts: ${problem}`);
  const points = logSpacedPoints(input.xMax, input.samples);
  const rows: PrimeCountRow[] = [];
  let rowMs = 0;
  const t0 = performance.now();
  const result = sweepPsi({
    limit: input.xMax,
    points,
    prec: PREC,
    onPoint: (rec) => {
      const r0 = performance.now();
      rows.push(rowAt(rows.length, rec.x, rec.primeCount, rec.psi));
      rowMs += performance.now() - r0;
      if (input.onProgress) input.onProgress(rows.length);
    },
    shouldStop: () => input.deadlineMs !== undefined && performance.now() > input.deadlineMs,
  });
  return {
    rows,
    points: points.length,
    reached: result.reached,
    stoppedBy: result.stopped ? "deadline" : "range_end",
    logEvaluations: result.logEvaluations,
    timing: { sweepMs: performance.now() - t0 - rowMs, rowMs },
  };
}
