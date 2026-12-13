/**
 * Hardy's Z(t) by the Riemann–Siegel formula with correction terms C0..C4.
 *
 *   a = √(t/2π),  N = ⌊a⌋,  p = a − N,
 *   Z(t) = 2 Σ_{n=1}^{N} n^{−1/2} cos(θ(t) − t·ln n) + (−1)^{N−1} a^{−1/2} Σ_{k=0}^{K} C_k(p) a^{−k} + R_K(t).
 *
 * The C_k are combinations of derivatives of Ψ(p) = cos(2π(p² − p − 1/16)) / cos(2πp) (Edwards, "Riemann's Zeta
 * Function", §7.4; Gabcke 1979):
 *   C0 = Ψ
 *   C1 = −Ψ⁽³⁾/(96π²)
 *   C2 = Ψ⁽²⁾/(64π²) + Ψ⁽⁶⁾/(18432π⁴)
 *   C3 = −Ψ⁽¹⁾/(64π²) − Ψ⁽⁵⁾/(3840π⁴) − Ψ⁽⁹⁾/(5308416π⁶)
 *   C4 = Ψ/(128π²) + 19Ψ⁽⁴⁾/(24576π⁴) + 11Ψ⁽⁸⁾/(5898240π⁶) + Ψ⁽¹²⁾/(2038431744π⁸)
 * (restated from the standard tables, not from the printed thesis; the tests check the assembled Z(t) against the
 * independent Euler–Maclaurin evaluator at t ≥ 200, which would expose a wrong constant at the 1e-6 level or worse).
 *
 * ERROR BOUND RELIED ON (Gabcke, W., "Neue Herleitung und explizite Restabschätzung der Riemann-Siegel-Formel",
 * Dissertation, Göttingen 1979, Satz 4.2.3 as restated in the secondary literature — UNVERIFIED CITATION: the thesis
 * itself was not read for this work): for t ≥ 200,
 *     |R_K(t)| ≤ d_K · t^{−(2K+3)/4},   d_0..d_4 = 0.127, 0.053, 0.011, 0.031, 0.017.
 * We use K = 4, so the stated regime is t ≥ 200 with a truncation bound 0.017·t^{−11/4} (≈ 4·10⁻¹¹ at t = 1400). Below
 * t = 200 this module refuses; hardy.ts uses Euler–Maclaurin there. Double precision is adequate in the regime used
 * here (t ≤ 10⁴): the phase θ − t·ln n is O(t·ln t) ≈ 10⁵, so each term carries an absolute rounding error of order
 * 10⁻¹¹, which roundingEstimate reports (an estimate, not a certified bound).
 *
 * Ψ is entire (its denominator's zeros at p = 1/4, 3/4 are cancelled by the numerator), so it and its derivatives
 * are evaluated from a Taylor series about p = 1/2 whose coefficients are generated ONCE in exact 640-bit BigInt
 * fixed-point arithmetic (bigfixed.ts) and then rounded to doubles; nothing depends on Math.cos near the removable
 * singularities.
 */
import * as F from "./bigfixed.ts";
import { theta, THETA_ASYMPTOTIC_MIN_T } from "./theta.ts";
import type { HardyValue } from "./euler-maclaurin.ts";

export const RS_MIN_T = THETA_ASYMPTOTIC_MIN_T; // 200: Gabcke's bound holds for t ≥ 200.
export const RS_TERMS = 4; // C0..C4
/** Gabcke's d_K constants (unverified citation, see header). */
export const GABCKE_D = [0.127, 0.053, 0.011, 0.031, 0.017] as const;
export const GABCKE_SOURCE =
  "Gabcke 1979 (Göttingen dissertation), Satz 4.2.3, |R_K(t)| ≤ d_K t^{-(2K+3)/4} for t ≥ 200, d_0..d_4 = 0.127, 0.053, 0.011, 0.031, 0.017 — restated from secondary literature, unverified against the thesis";

const EPS = Math.pow(2, -52);
const DEGREE = 120; // Taylor degree in x = p − 1/2; the series is entire and at |x| ≤ 1/2 the tail is far below 1e-30.
const MAX_DERIV = 12;

let derivSeries: number[][] | null = null;

/**
 * Taylor coefficients of Ψ about p = 1/2 in x = p − 1/2:  Ψ = −cos(2πx² − 5π/8) / cos(2πx).
 * Returns, for j = 0..12, the double coefficients of the series of Ψ⁽ʲ⁾ in x.
 */
export function psiDerivativeSeries(): number[][] {
  if (derivSeries) return derivSeries;
  const f = F.fixed(640);
  const PI = F.pi(f);
  const TWO_PI = PI << F.B1;
  // e_n = (2π)^n / n!
  const e: bigint[] = [f.one];
  for (let n = 1; n <= DEGREE + 4; n++) e.push(F.divInt(F.mul(f, e[n - 1], TWO_PI), n));
  // numerator series a(x) = −cos(2πx² − 5π/8) = −[cos(2πx²)cos(5π/8) + sin(2πx²)sin(5π/8)]
  const fiveEighthsPi = F.divInt(PI * BigInt(5), 8);
  const { cos: c58, sin: s58 } = F.cosSin(f, fiveEighthsPi);
  const a: bigint[] = new Array(DEGREE + 1).fill(F.B0);
  for (let k = 0; 4 * k <= DEGREE; k++) {
    const sign = k % 2 === 0 ? F.B1 : -F.B1;
    a[4 * k] -= sign * F.mul(f, e[2 * k], c58);
    if (4 * k + 2 <= DEGREE) a[4 * k + 2] -= sign * F.mul(f, e[2 * k + 1], s58);
  }
  // denominator series b(x) = cos(2πx) = Σ (−1)^k e_{2k} x^{2k}
  const b: bigint[] = new Array(DEGREE + 1).fill(F.B0);
  for (let k = 0; 2 * k <= DEGREE; k++) b[2 * k] = k % 2 === 0 ? e[2 * k] : -e[2 * k];
  // q = a / b as formal power series (b_0 = 1).
  const q: bigint[] = [];
  for (let n = 0; n <= DEGREE; n++) {
    let acc = a[n];
    for (let k = 1; k <= n; k++) if (b[k] !== F.B0) acc -= F.mul(f, b[k], q[n - k]);
    q.push(acc);
  }
  const out: number[][] = [];
  for (let j = 0; j <= MAX_DERIV; j++) {
    const row: number[] = [];
    for (let m = 0; m + j <= DEGREE; m++) {
      // coefficient of x^m in Ψ⁽ʲ⁾ = q_{m+j} · (m+j)!/m!
      let falling = F.B1;
      for (let i = m + 1; i <= m + j; i++) falling *= BigInt(i);
      row.push(F.toNumber(f, q[m + j] * falling));
    }
    out.push(row);
  }
  derivSeries = out;
  return out;
}

function horner(coeffs: number[], x: number): number {
  let v = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) v = v * x + coeffs[i];
  return v;
}

/** Ψ⁽ʲ⁾(p) for p in [0, 1). */
export function psiDerivative(j: number, p: number): number {
  const s = psiDerivativeSeries();
  if (!Number.isInteger(j) || j < 0 || j > MAX_DERIV) throw new RangeError("derivative order 0..12");
  return horner(s[j], p - 0.5);
}

/** C_0..C_4 at p. */
export function rsCoefficients(p: number): number[] {
  const d = (j: number) => psiDerivative(j, p);
  const pi2 = Math.PI * Math.PI;
  const pi4 = pi2 * pi2;
  const pi6 = pi4 * pi2;
  const pi8 = pi4 * pi4;
  return [
    d(0),
    -d(3) / (96 * pi2),
    d(2) / (64 * pi2) + d(6) / (18432 * pi4),
    -d(1) / (64 * pi2) - d(5) / (3840 * pi4) - d(9) / (5308416 * pi6),
    d(0) / (128 * pi2) + (19 * d(4)) / (24576 * pi4) + (11 * d(8)) / (5898240 * pi6) + d(12) / (2038431744 * pi8),
  ];
}

export interface RsValue extends HardyValue {
  /** Partial sums of the correction: z with C0..C_K for K = 0..4 (for convergence diagnostics in tests). */
  partials: number[];
  N: number;
}

/** Z(t) by Riemann–Siegel with C0..C4. Refuses t < 200 (outside the cited bound's regime). */
export function hardyZRS(t: number, terms: number = RS_TERMS): RsValue {
  if (!Number.isFinite(t) || t < RS_MIN_T) throw new RangeError(`hardyZRS: t must be ≥ ${RS_MIN_T} (Gabcke regime)`);
  if (!Number.isInteger(terms) || terms < 0 || terms > RS_TERMS) throw new RangeError("terms 0..4");
  const th = theta(t);
  const a = Math.sqrt(t / (2 * Math.PI));
  const N = Math.floor(a);
  const p = a - N;
  let main = 0;
  let rounding = 0;
  for (let n = 1; n <= N; n++) {
    const ph = th.theta - t * Math.log(n);
    const w = 1 / Math.sqrt(n);
    main += w * Math.cos(ph);
    rounding += w * (Math.abs(th.theta) + Math.abs(t * Math.log(n)) + 2);
  }
  main *= 2;
  rounding *= 2;
  const C = rsCoefficients(p);
  const sign = (N - 1) % 2 === 0 ? 1 : -1;
  const scale = sign / Math.sqrt(a);
  const partials: number[] = [];
  let corr = 0;
  let ak = 1;
  for (let k = 0; k <= RS_TERMS; k++) {
    corr += C[k] * ak;
    ak /= a;
    partials.push(main + scale * corr);
  }
  const z = partials[terms];
  const truncationBound = GABCKE_D[terms] * Math.pow(t, -(2 * terms + 3) / 4);
  return {
    z,
    partials,
    N,
    imaginaryResidue: 0,
    truncationBound,
    roundingEstimate: 4 * EPS * rounding + 2 * Math.sqrt(N) * (th.truncationBound + th.roundingEstimate) * 2,
    method: "riemann-siegel",
  };
}
