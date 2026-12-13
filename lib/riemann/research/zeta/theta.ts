/**
 * The Riemann–Siegel theta function θ(t) = arg Γ(1/4 + it/2) − (t/2)·ln π (continuous branch, θ(0) = 0), in two
 * independent implementations that the tests compare against each other:
 *
 *  - thetaStirling: Im log Γ(1/4 + it/2) by Stirling's series after shifting the argument to |z| ≥ 20 with the
 *    recurrence log Γ(z) = log Γ(z + M) − Σ log(z + j). Valid for every t > 0. Truncation after K = 10 Bernoulli
 *    terms: for Re z > 0 the Stirling remainder is at most |B_{2K+2}| / ((2K+2)(2K+1)|z|^{2K+1}) · sec^{2K+2}(arg z / 2)
 *    (Whittaker & Watson §12.33 / DLMF 5.11.ii — standard statement; restated from memory, "unverified citation"
 *    for the exact constant), which at |z| ≥ 20 is below 1e-22.
 *  - thetaAsymptotic: the asymptotic expansion
 *      θ(t) = (t/2)·ln(t/2π) − t/2 − π/8 + 1/(48t) + 7/(5760t³) + 31/(80640t⁵) + 127/(430080t⁷) + 511/(1216512t⁹) + …
 *    (DLMF 25.10 / Edwards, "Riemann's Zeta Function" §6.5; coefficients cross-checked here against thetaStirling,
 *    not against the printed source). Used only for t ≥ 200, where the first omitted term is below 1e-25.
 *
 * Both report a floating-point rounding ESTIMATE (a few ulps of the largest intermediate), not a certified bound.
 */
import { bernoulli } from "./bigfixed.ts";

const EPS = Math.pow(2, -52);
const LN_PI = Math.log(Math.PI);
const STIRLING_K = 10;

let stirlingCoefficients: number[] | null = null;
/** c_k = B_{2k} / (2k(2k−1)), k = 1..K+1 (the last one only for the remainder estimate). */
function stirlingCoeffs(): number[] {
  if (stirlingCoefficients) return stirlingCoefficients;
  const b = bernoulli(2 * STIRLING_K + 2);
  const out: number[] = [];
  for (let k = 1; k <= STIRLING_K + 1; k++) {
    const [num, den] = b[2 * k];
    out.push(Number(num) / Number(den) / (2 * k * (2 * k - 1)));
  }
  stirlingCoefficients = out;
  return out;
}

export interface ThetaValue {
  theta: number;
  /** Truncation bound of the series used (rigorous form stated above; constant restated from the literature). */
  truncationBound: number;
  /** Floating-point rounding estimate (not certified). */
  roundingEstimate: number;
  method: "stirling" | "asymptotic";
}

export function thetaStirling(t: number): ThetaValue {
  if (!(t > 0) || !Number.isFinite(t)) throw new RangeError("thetaStirling needs a finite t > 0");
  const c = stirlingCoeffs();
  const x0 = 0.25;
  const y = t / 2;
  let M = 0;
  while (Math.hypot(x0 + M, y) < 20) M++;
  const x = x0 + M;
  const L = 0.5 * Math.log(x * x + y * y);
  const A = Math.atan2(y, x);
  // Im[(z − 1/2) log z − z + ½ log 2π] = (x − ½)·A + y·L − y
  let im = (x - 0.5) * A + y * L - y;
  // Σ c_k · Im z^{−(2k−1)}: z^{-1} = (x − iy)/|z|², powers by repeated multiplication.
  const r2 = x * x + y * y;
  const ir = x / r2;
  const ii = -y / r2;
  const w2r = ir * ir - ii * ii;
  const w2i = 2 * ir * ii;
  let pr = ir;
  let pi_ = ii;
  for (let k = 1; k <= STIRLING_K; k++) {
    im += c[k - 1] * pi_;
    const nr = pr * w2r - pi_ * w2i;
    const ni = pr * w2i + pi_ * w2r;
    pr = nr;
    pi_ = ni;
  }
  // Undo the shift: Im log Γ(z) = Im log Γ(z + M) − Σ_{j<M} arg(z + j).
  let shift = 0;
  for (let j = 0; j < M; j++) shift += Math.atan2(y, x0 + j);
  const theta = im - shift - (t / 2) * LN_PI;
  const absZ = Math.sqrt(r2);
  const sec2 = 1 / Math.cos(A / 2) / Math.cos(A / 2);
  const truncationBound = Math.abs(c[STIRLING_K]) / Math.pow(absZ, 2 * STIRLING_K + 1) * Math.pow(sec2, STIRLING_K + 1);
  const roundingEstimate = 8 * EPS * (Math.abs((x - 0.5) * A) + Math.abs(y * L) + y + Math.abs(shift) + (t / 2) * LN_PI + 1);
  return { theta, truncationBound, roundingEstimate, method: "stirling" };
}

export const THETA_ASYMPTOTIC_MIN_T = 200;

export function thetaAsymptotic(t: number): ThetaValue {
  if (!(t >= 1) || !Number.isFinite(t)) throw new RangeError("thetaAsymptotic needs a finite t ≥ 1");
  const it = 1 / t;
  const it2 = it * it;
  const tail = it * (1 / 48 + it2 * (7 / 5760 + it2 * (31 / 80640 + it2 * (127 / 430080 + it2 * (511 / 1216512)))));
  const main = (t / 2) * Math.log(t / (2 * Math.PI)) - t / 2 - Math.PI / 8;
  // Next coefficient of the series is 1414477/1476034560 (as printed in the usual tables; only used as a size bound).
  const truncationBound = (1414477 / 1476034560) * Math.pow(it, 11) * 4;
  const roundingEstimate = 8 * EPS * (Math.abs(main) + t);
  return { theta: main + tail, truncationBound, roundingEstimate, method: "asymptotic" };
}

/** θ(t): Stirling below THETA_ASYMPTOTIC_MIN_T, asymptotic series at and above it. */
export function theta(t: number): ThetaValue {
  return t >= THETA_ASYMPTOTIC_MIN_T ? thetaAsymptotic(t) : thetaStirling(t);
}

/** θ'(t) ≈ ½·ln(t/2π) + 1/(48t²)·(−1)… — used only as a Newton/step-size guide, never as a result. */
export function thetaPrimeApprox(t: number): number {
  return 0.5 * Math.log(t / (2 * Math.PI)) - 1 / (48 * t * t);
}
