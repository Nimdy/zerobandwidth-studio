/**
 * ζ(σ + it) by Euler–Maclaurin summation — the INDEPENDENT reference evaluator for this package. It shares nothing
 * with the Riemann–Siegel code except θ (and the tests compare θ's two implementations separately).
 *
 *   ζ(s) = Σ_{n<N} n^{−s} + N^{1−s}/(s−1) + N^{−s}/2 + Σ_{k=1}^{m} T_k + E_m,
 *   T_k  = B_{2k}/(2k)! · s(s+1)…(s+2k−2) · N^{−s−2k+1}.
 *
 * Remainder: |E_m| ≤ |s + 2m + 1| / (σ + 2m + 1) · |T_{m+1}| for σ > −(2m+1) (Edwards, "Riemann's Zeta Function",
 * 1974, §6.4; restated from memory — "unverified citation" for the exact form). We choose N ≥ (|t| + 2m + 10)/π so
 * the terms decrease geometrically, sum until |T_{m+1}| is negligible, and report that bound.
 *
 * Floating point: each n^{−s} carries a phase error of about t·ln(n)·ε; the reported roundingEstimate sums those
 * worst-case per-term errors. It is an ESTIMATE (Math.log/cos/sin are faithfully but not correctly rounded in V8),
 * not an interval-arithmetic bound.
 */
import { bernoulli } from "./bigfixed.ts";
import { theta } from "./theta.ts";

const EPS = Math.pow(2, -52);
const MAX_M = 40;

let bernoulliRatios: number[] | null = null;
/** B_{2k}/(2k)! for k = 1..MAX_M+1, from exact rationals. */
function ratios(): number[] {
  if (bernoulliRatios) return bernoulliRatios;
  const b = bernoulli(2 * MAX_M + 2);
  const out: number[] = [];
  let fact = BigInt(1);
  let n = 0;
  for (let k = 1; k <= MAX_M + 1; k++) {
    while (n < 2 * k) { n++; fact *= BigInt(n); }
    const [num, den] = b[2 * k];
    // num / (den · (2k)!) — scale to keep 64 significant bits before converting.
    const D = den * fact;
    const neg = num < BigInt(0);
    const a = neg ? -num : num;
    const shift = Math.max(0, D.toString(2).length - a.toString(2).length + 64);
    const q = (a << BigInt(shift)) / D;
    const v = Number(q) * Math.pow(2, -shift);
    out.push(neg ? -v : v);
  }
  bernoulliRatios = out;
  return out;
}

export interface ZetaValue {
  re: number;
  im: number;
  /** Euler–Maclaurin truncation bound (form stated above). */
  truncationBound: number;
  /** Floating-point rounding estimate (not certified). */
  roundingEstimate: number;
  N: number;
  m: number;
}

export function zetaEM(sigma: number, t: number): ZetaValue {
  if (!Number.isFinite(sigma) || !Number.isFinite(t) || sigma < 0 || sigma > 4) throw new RangeError("zetaEM: σ must be in [0, 4]");
  const r = ratios();
  const at = Math.abs(t);
  const N = Math.max(10, Math.ceil((at + 2 * MAX_M + 10) / Math.PI));
  let re = 0;
  let im = 0;
  let rounding = 0;
  for (let n = 1; n < N; n++) {
    const ln = Math.log(n);
    const mag = Math.exp(-sigma * ln);
    const ph = t * ln;
    re += mag * Math.cos(ph);
    im -= mag * Math.sin(ph);
    rounding += mag * (Math.abs(ph) + 2);
  }
  const lnN = Math.log(N);
  const magN = Math.exp(-sigma * lnN);
  const cN = Math.cos(t * lnN);
  const sN = -Math.sin(t * lnN);
  // N^{-s} = magN·(cN + i sN)
  // N^{1-s}/(s-1) = N · N^{-s} / ((σ−1) + it)
  {
    const ar = N * magN * cN;
    const ai = N * magN * sN;
    const dr = sigma - 1;
    const di = t;
    const dd = dr * dr + di * di;
    re += (ar * dr + ai * di) / dd;
    im += (ai * dr - ar * di) / dd;
  }
  re += 0.5 * magN * cN;
  im += 0.5 * magN * sN;
  rounding += magN * (Math.abs(t * lnN) + 2) * (1 + N / Math.max(1, Math.hypot(sigma - 1, t)));
  // Correction terms: running product P_k = s(s+1)…(s+2k−2) · N^{−s−2k+1}.
  // Start: P_1 = s · N^{−s−1}.
  let pr = (sigma * cN - t * sN) * magN / N;
  let pi = (sigma * sN + t * cN) * magN / N;
  let m = 0;
  let bound = Infinity;
  for (let k = 1; k <= MAX_M; k++) {
    const tr = r[k - 1] * pr;
    const ti = r[k - 1] * pi;
    re += tr;
    im += ti;
    m = k;
    // P_{k+1} = P_k · (s + 2k − 1)(s + 2k) / N²
    const a1r = sigma + 2 * k - 1;
    const a2r = sigma + 2 * k;
    const fr = a1r * a2r - t * t;
    const fi = t * (a1r + a2r);
    const nr = (pr * fr - pi * fi) / (N * N);
    const ni = (pr * fi + pi * fr) / (N * N);
    pr = nr;
    pi = ni;
    const nextMag = Math.abs(r[k]) * Math.hypot(pr, pi);
    bound = Math.hypot(sigma + 2 * k + 1, t) / (sigma + 2 * k + 1) * nextMag;
    if (bound < 1e-22 * Math.max(1, Math.hypot(re, im))) break;
  }
  return { re, im, truncationBound: bound, roundingEstimate: 4 * EPS * rounding, N, m };
}

export interface HardyValue {
  z: number;
  /** |Im(e^{iθ} ζ(½+it))|: zero in exact arithmetic; a free consistency check on θ and ζ. */
  imaginaryResidue: number;
  truncationBound: number;
  roundingEstimate: number;
  method: "euler-maclaurin" | "riemann-siegel";
}

/** Z(t) = e^{iθ(t)} ζ(½ + it) through Euler–Maclaurin. */
export function hardyZEM(t: number): HardyValue {
  const th = theta(t);
  const zv = zetaEM(0.5, t);
  const c = Math.cos(th.theta);
  const s = Math.sin(th.theta);
  const z = c * zv.re - s * zv.im;
  const imag = s * zv.re + c * zv.im;
  const absZeta = Math.hypot(zv.re, zv.im);
  return {
    z,
    imaginaryResidue: Math.abs(imag),
    truncationBound: zv.truncationBound + absZeta * th.truncationBound,
    roundingEstimate: zv.roundingEstimate + absZeta * (th.roundingEstimate + 2 * EPS),
    method: "euler-maclaurin",
  };
}
