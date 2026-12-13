/**
 * Hardy's Z(t) with a per-evaluation error estimate: Euler–Maclaurin below t = 200, Riemann–Siegel (C0..C4, Gabcke
 * bound) at and above. `errorEstimate` = truncation bound + floating-point rounding estimate; a sign of Z is treated
 * as known only when |Z| exceeds it. That is a numerical-analysis judgement, not an interval-arithmetic proof.
 */
import { hardyZEM, type HardyValue } from "./euler-maclaurin.ts";
import { hardyZRS, RS_MIN_T } from "./riemann-siegel.ts";

export interface HardyEval {
  t: number;
  z: number;
  errorEstimate: number;
  method: HardyValue["method"];
}

export function hardyZ(t: number): HardyEval {
  const v = t >= RS_MIN_T ? hardyZRS(t) : hardyZEM(t);
  return { t, z: v.z, errorEstimate: v.truncationBound + v.roundingEstimate + v.imaginaryResidue, method: v.method };
}

/** The independent evaluator, for cross-checks. */
export function hardyZIndependent(t: number): HardyEval {
  const v = hardyZEM(t);
  return { t, z: v.z, errorEstimate: v.truncationBound + v.roundingEstimate + v.imaginaryResidue, method: v.method };
}
