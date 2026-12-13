/**
 * Samplers of the three error models (preregistration v2 §B; protocol choices C06–C09, C17).
 *
 *  E-compliant (RLWE/MLWE): the DUAL form with a spherical continuous Gaussian D_r on H (Peikert 2016 §2.1:
 *    rho_r(x) = exp(−π||x||²/r²), so every real H-coordinate is N(0, r²/2π)) at Peikert's width r = 2, mapped to
 *    R = Z[α] by the tweak t = f'(α) (tR^∨ = R) and to coefficients by T = M⁻¹·D_t (from hzk-field.gp), then
 *    discretised by coordinate-wise rounding (a valid discretisation: ⌊z + e⌉ = z + ⌊e⌉ for integer z; Peikert §5.1
 *    footnote 8).
 *  E-coefficient: a spherical continuous Gaussian on the coefficients with parameter 2·sqrt(n), rounded.
 *  E-narrow: the same with parameter ν·2·sqrt(n), ν = 1/4.
 *  NTRU: fixed-weight ternary keys of weight round(2n/3) (E-compliant) or round(n/3) (E-narrow), or i.i.d. rounded
 *  Gaussians of variance 2/3 (E-coefficient).
 *
 * Every draw comes from a named Stream (rng.ts); callers record the stream label with the instance.
 */
import { HZK_PROTOCOL, type ErrorModel } from "./protocol.ts";
import type { Stream } from "./rng.ts";

export interface FieldGeometry {
  n: number;
  /** Tweak matrix T (n×n, row-major): coefficients of t·e from the H-coordinates of e. */
  tweak: number[][];
  tweakSingularMax: number;
  tweakSingularMin: number;
}

/** Continuous (unrounded) error vector of the model, in power-basis coefficients. */
export function continuousError(model: ErrorModel, geo: FieldGeometry, s: Stream): number[] {
  const n = geo.n;
  if (model === "compliant") {
    const sd = HZK_PROTOCOL.errorModels.compliantR / Math.sqrt(2 * Math.PI);
    const z = Array.from({ length: n }, () => sd * s.normal());
    return geo.tweak.map((row) => {
      let acc = 0;
      for (let j = 0; j < n; j++) acc += row[j] * z[j];
      return acc;
    });
  }
  const sd = coefficientSigma(model, n);
  return Array.from({ length: n }, () => sd * s.normal());
}

/** Standard deviation of the coefficient models (E-coefficient, E-narrow) at degree n. */
export function coefficientSigma(model: "coefficient" | "narrow", n: number): number {
  const param = HZK_PROTOCOL.errorModels.coefficientParameterPerSqrtN * Math.sqrt(n) * (model === "narrow" ? HZK_PROTOCOL.errorModels.narrowNu : 1);
  return param / Math.sqrt(2 * Math.PI);
}

/** One discrete error / secret polynomial of the model (coordinate-wise rounding). */
export function sampleError(model: ErrorModel, geo: FieldGeometry, s: Stream): number[] {
  return continuousError(model, geo, s).map((v) => Math.round(v));
}

/**
 * Expected RMS coefficient standard deviation of the DISCRETE error (used by the estimators): the continuous
 * variance plus 1/12 for rounding (the rounding error is approximately uniform on [−1/2, 1/2] when the continuous
 * spread is ≳ 1; for narrower errors it is an approximation, recorded as such).
 */
export function rmsSigma(model: ErrorModel, geo: FieldGeometry): number {
  const n = geo.n;
  let v: number;
  if (model === "compliant") {
    const sd2 = HZK_PROTOCOL.errorModels.compliantR ** 2 / (2 * Math.PI);
    let fro = 0;
    for (const row of geo.tweak) for (const c of row) fro += c * c;
    v = (sd2 * fro) / n;
  } else {
    v = coefficientSigma(model, n) ** 2;
  }
  return Math.sqrt(v + 1 / 12);
}

/** Peikert compliance ratio of the model (C10): r_min/2. Compliant: r/2 (rounding only widens). */
export function complianceRatio(model: ErrorModel, geo: FieldGeometry): number {
  if (model === "compliant") return HZK_PROTOCOL.errorModels.compliantR / HZK_PROTOCOL.peikertWidth;
  return (Math.sqrt(2 * Math.PI) * coefficientSigma(model, geo.n)) / geo.tweakSingularMax / HZK_PROTOCOL.peikertWidth;
}

/** Uniform residue polynomial of degree < n mod q. */
export function uniformPoly(n: number, q: number, s: Stream): number[] {
  return Array.from({ length: n }, () => s.below(q));
}

// ---------------------------------------------------------------------------------------------------------------
// NTRU keys

export function ntruKeyVariance(model: ErrorModel): number {
  return model === "narrow" ? HZK_PROTOCOL.errorModels.ntruNarrowDensity : HZK_PROTOCOL.errorModels.ntruDensity;
}

/** One NTRU key polynomial of degree < n. */
export function ntruKey(model: ErrorModel, n: number, s: Stream): number[] {
  if (model !== "coefficient") {
    const w = Math.round(ntruKeyVariance(model) * n);
    const pos = s.shuffle(Array.from({ length: n }, (_, i) => i)).slice(0, w);
    const out = new Array<number>(n).fill(0);
    for (const p of pos) out[p] = s.below(2) ? 1 : -1;
    return out;
  }
  const sd = Math.sqrt(ntruKeyVariance(model));
  return Array.from({ length: n }, () => Math.round(sd * s.normal()));
}
