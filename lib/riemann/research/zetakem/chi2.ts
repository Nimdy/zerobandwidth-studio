/**
 * A2 / A2-M: the evaluation (χ²) distinguisher of Eisenträger–Hallgren–Lauter 2014, Elias–Lauter–Ozman–Stange 2015,
 * Chen–Lauter–Stange 2016 and Castryck–Iliashenko–Vercauteren 2016 (preregistration v1 §3, v2 §A), in TypeScript.
 *
 * For every root α of f mod q (= every degree-1 prime above q, as q is coprime to the index), every sample is mapped
 * to F_q by evaluation at α. For every guess of the secret's image (s(α) for Ring-LWE; the pair (s1(α), s2(α)) for
 * Module-LWE rank 2) the residuals b(α) − a(α)·s(α) are binned into K = min(q, ⌊N/10⌋) cells (cell(v) = ⌊vK/q⌋,
 * expected counts N·|cell|/q) and Pearson's χ² against uniform is computed with K − 1 degrees of freedom.
 * SUCCESS: some guess rejects uniformity at family-wise level α = 0.001 with Bonferroni over (guesses × roots), AND
 * the same test on the same number of uniform pairs (same roots, same α) rejects nothing (the per-instance check).
 * No root: the attack does not apply (label 0, recorded as "no degree-1 prime").
 */
import { evalMod, rootsMod } from "./poly.ts";
import { HZK_PROTOCOL } from "./protocol.ts";

// ---------------------------------------------------------------------------------------------------------------
// The χ² upper tail, in logs (Numerical Recipes gammq: series below a + 1, Lentz continued fraction above).

const LANCZOS = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

export function lnGamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * z))) - lnGamma(1 - z);
  z -= 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < LANCZOS.length; i++) x += LANCZOS[i] / (z + i + 1);
  const t = z + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** log Q(a, x), the regularised upper incomplete gamma function. */
export function logGammaQ(a: number, x: number): number {
  if (x <= 0) return 0;
  const gln = lnGamma(a);
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 0; n < 10_000; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-16) break;
    }
    const p = sum * Math.exp(-x + a * Math.log(x) - gln);
    return Math.log1p(-Math.min(p, 1 - 1e-300));
  }
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10_000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return -x + a * Math.log(x) - gln + Math.log(h);
}

/** log P(χ²_df ≥ stat). */
export function chiSquareLogSf(stat: number, df: number): number {
  return logGammaQ(df / 2, stat / 2);
}

// ---------------------------------------------------------------------------------------------------------------

export interface ChiSquareResult {
  applicable: boolean;
  roots: number[];
  cells: number;
  tests: number;
  logBonferroniLevel: number;
  /** Smallest log p-value over all guesses and roots, and where. */
  minLogP: number | null;
  argmin: { root: number; guess: number[] } | null;
  rejected: boolean;
  uniformMinLogP: number | null;
  uniformRejected: boolean;
  success: boolean;
  truncated: boolean;
  ms: number;
}

class Binner {
  readonly cells: number;
  readonly cellOf: Int32Array;
  readonly expected: Float64Array;
  constructor(q: number, samples: number) {
    this.cells = Math.max(2, Math.min(q, Math.floor(samples / HZK_PROTOCOL.samples.chiSquareMinExpected)));
    this.cellOf = new Int32Array(q);
    const size = new Float64Array(this.cells);
    for (let v = 0; v < q; v++) { const c = Math.floor((v * this.cells) / q); this.cellOf[v] = c; size[c]++; }
    this.expected = size.map((s) => (samples * s) / q);
  }
  stat(counts: Int32Array): number {
    let x = 0;
    for (let k = 0; k < this.cells; k++) { const d = counts[k] - this.expected[k]; x += (d * d) / this.expected[k]; }
    return x;
  }
}

/**
 * The scan at one root for Ring-LWE (one secret component) or Module-LWE (two): ev[c][i] is a_c(α) of sample i,
 * bv[i] is b(α). Returns the smallest log p-value and its guess; stops early (returns) once a guess is below
 * `stopBelow` when that is not null.
 */
function scanRoot(q: number, ev: Int32Array[], bv: Int32Array, binner: Binner, deadline: number): { minLogP: number; guess: number[]; truncated: boolean } {
  const N = bv.length;
  const df = binner.cells - 1;
  const counts = new Int32Array(binner.cells);
  const resid = new Int32Array(N);
  let best = Infinity;
  let bestGuess: number[] = [];
  const evalGuess = (base: Int32Array, a: Int32Array, g: number): number => {
    counts.fill(0);
    for (let i = 0; i < N; i++) {
      let v = (base[i] - a[i] * g) % q;
      if (v < 0) v += q;
      counts[binner.cellOf[v]]++;
    }
    return chiSquareLogSf(binner.stat(counts), df);
  };
  if (ev.length === 1) {
    for (let g = 0; g < q; g++) {
      const lp = evalGuess(bv, ev[0], g);
      if (lp < best) { best = lp; bestGuess = [g]; }
    }
    return { minLogP: best, guess: bestGuess, truncated: false };
  }
  for (let g1 = 0; g1 < q; g1++) {
    for (let i = 0; i < N; i++) { let v = (bv[i] - ev[0][i] * g1) % q; if (v < 0) v += q; resid[i] = v; }
    for (let g2 = 0; g2 < q; g2++) {
      const lp = evalGuess(resid, ev[1], g2);
      if (lp < best) { best = lp; bestGuess = [g1, g2]; }
    }
    if (Date.now() > deadline) return { minLogP: best, guess: bestGuess, truncated: true };
  }
  return { minLogP: best, guess: bestGuess, truncated: false };
}

/**
 * Run A2 (components = 1) or A2-M (components = 2).
 * samples: a[c][i] (polynomial, constant term first) and b[i]; uniformSamples: the same shapes, uniform.
 */
export function chiSquareAttack(args: {
  phi: readonly number[];
  q: number;
  a: number[][][];
  b: number[][];
  uniformA: number[][][];
  uniformB: number[][];
  budgetMs: number;
}): ChiSquareResult {
  const t0 = Date.now();
  const deadline = t0 + args.budgetMs;
  const { q } = args;
  const components = args.a.length;
  const roots = rootsMod(args.phi, q);
  const N = args.b.length;
  const binner = new Binner(q, N);
  const tests = Math.pow(q, components) * roots.length;
  const logLevel = Math.log(HZK_PROTOCOL.attacks.chiSquareAlpha) - Math.log(Math.max(tests, 1));
  const base: ChiSquareResult = {
    applicable: roots.length > 0, roots, cells: binner.cells, tests, logBonferroniLevel: logLevel,
    minLogP: null, argmin: null, rejected: false, uniformMinLogP: null, uniformRejected: false, success: false, truncated: false, ms: 0,
  };
  if (!roots.length) { base.ms = Date.now() - t0; return base; }
  if (tests * N * 2 > HZK_PROTOCOL.attacks.chiSquareMaxOps) { base.truncated = true; base.ms = Date.now() - t0; return base; }
  const run = (aa: number[][][], bb: number[][]): { minLogP: number; argmin: { root: number; guess: number[] }; truncated: boolean } => {
    let best = Infinity;
    let argmin = { root: roots[0], guess: [] as number[] };
    let truncated = false;
    for (const alpha of roots) {
      const ev = aa.map((comp) => Int32Array.from(comp.map((p) => evalMod(p, alpha, q))));
      const bv = Int32Array.from(bb.map((p) => evalMod(p, alpha, q)));
      const r = scanRoot(q, ev, bv, binner, deadline);
      if (r.minLogP < best) { best = r.minLogP; argmin = { root: alpha, guess: r.guess }; }
      if (r.truncated || Date.now() > deadline) { truncated = true; break; }
    }
    return { minLogP: best, argmin, truncated };
  };
  const real = run(args.a, args.b);
  base.minLogP = real.minLogP;
  base.argmin = real.argmin;
  base.rejected = real.minLogP < logLevel;
  const uni = run(args.uniformA, args.uniformB);
  base.uniformMinLogP = uni.minLogP;
  base.uniformRejected = uni.minLogP < logLevel;
  base.truncated = real.truncated || uni.truncated;
  base.success = !base.truncated && base.rejected && !base.uniformRejected;
  base.ms = Date.now() - t0;
  return base;
}
