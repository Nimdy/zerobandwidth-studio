/**
 * Conventional-hardness estimators (the B / B⁺ screening quantities of preregistration v2 §C). Every formula is the
 * published one, specialised as the protocol record states (HZK_CHOICES C11, C12, C19, C20). A LARGER required
 * root-Hermite factor means an EASIER instance (a weaker reduction suffices).
 */
import { HZK_PROTOCOL } from "./protocol.ts";

/**
 * Primal uSVP, ADPS16 (Alkim–Ducas–Pöppelmann–Schwabe, "Post-quantum key exchange — a new hope", USENIX Security
 * 2016, ePrint 2015/1092, §6.3): BKZ-β recovers the target when
 *     sqrt(β/d) · ||target|| <= δ^(2β − d) · Vol(L)^(1/d).
 * Solved for δ at β = 2 (LLL):  δ_req = (Vol^(1/d) · sqrt(d/β) / ||target||)^(1/(d − 2β)).
 * Bai–Galbraith embedding (Bai–Galbraith 2014) of m LWE equations in n unknowns with Kannan constant t:
 *     d = n + m + 1,  Vol = q^m · t,  ||target||^2 = n σ_s^2 + m σ_e^2 + t^2.
 */
export function primalDeltaReq(args: { n: number; m: number; q: number; sigmaS: number; sigmaE: number; t?: number; beta?: number }): number {
  const t = args.t ?? HZK_PROTOCOL.samples.embeddingT;
  const beta = args.beta ?? HZK_PROTOCOL.estimators.primalBeta;
  const d = args.n + args.m + 1;
  const logVolPerDim = (args.m * Math.log(args.q) + Math.log(t)) / d;
  const target = Math.sqrt(args.n * args.sigmaS ** 2 + args.m * args.sigmaE ** 2 + t * t);
  return Math.exp((logVolPerDim + 0.5 * Math.log(d / beta) - Math.log(target)) / (d - 2 * beta));
}

/** Inverse of primalDeltaReq in q (it is increasing in q): the real q at which δ_req = delta. */
export function primalQForDelta(delta: number, args: { n: number; m: number; sigmaS: number; sigmaE: number; t?: number; beta?: number }): number {
  const t = args.t ?? HZK_PROTOCOL.samples.embeddingT;
  const beta = args.beta ?? HZK_PROTOCOL.estimators.primalBeta;
  const d = args.n + args.m + 1;
  const target = Math.sqrt(args.n * args.sigmaS ** 2 + args.m * args.sigmaE ** 2 + t * t);
  const logVolPerDim = (d - 2 * beta) * Math.log(delta) - 0.5 * Math.log(d / beta) + Math.log(target);
  return Math.exp((logVolPerDim * d - Math.log(t)) / args.m);
}

/**
 * Dual distinguishing attack, the closed form of Micciancio–Regev 2009 (§5.4) and Lindner–Peikert 2011 (CT-RSA,
 * ePrint 2010/613, §5.2): a dual vector w of length c distinguishes with advantage ε = exp(−π (c·s/q)^2) for
 * Gaussian parameter s = sqrt(2π)·σ, so c = (q/s)·sqrt(ln(1/ε)/π); at the optimal sample count, reduction of root-
 * Hermite factor δ yields c = 2^(2·sqrt(n·lg q·lg δ)), hence  lg δ_req = (lg c)^2 / (4 n lg q).
 * When c <= 1 the distinguisher needs no reduction at all and δ_req is reported as 2^(1/(4 n lg q))-scale floor 1.
 */
export function dualDeltaReq(args: { n: number; q: number; sigma: number; epsilon?: number }): number {
  const eps = args.epsilon ?? HZK_PROTOCOL.estimators.dualEpsilon;
  const s = Math.sqrt(2 * Math.PI) * args.sigma;
  const c = (args.q / s) * Math.sqrt(Math.log(1 / eps) / Math.PI);
  if (c <= 1) return 1;
  const lgc = Math.log2(c);
  return Math.pow(2, (lgc * lgc) / (4 * args.n * Math.log2(args.q)));
}

/**
 * Ducas–van Woerden 2021 ("NTRU fatigue: how stretched is overstretched?", ASIACRYPT 2021): the concrete fatigue
 * point q* ≈ 0.004·n^2.484 for ternary keys; general-secret form q* = 0.0058·σ²·n^2.484 (σ² the key-coefficient
 * variance). The overstretch ratio is log q / log q*.
 */
export function fatiguePoint(n: number, keyVariance: number): number {
  return HZK_PROTOCOL.estimators.fatigueConstant * keyVariance * Math.pow(n, HZK_PROTOCOL.estimators.fatigueExponent);
}
export function fatigueRatio(q: number, n: number, keyVariance: number): number {
  return Math.log(q) / Math.log(fatiguePoint(n, keyVariance));
}
export function qForFatigueRatio(ratio: number, n: number, keyVariance: number): number {
  return Math.exp(ratio * Math.log(fatiguePoint(n, keyVariance)));
}

/**
 * The NTRU lattice {(x, y): y = h x mod q} has dimension 2n and volume q^n; ADPS16 at β = 2 with target (f, g):
 *     δ_req = (sqrt(q) · sqrt(2n/β) / ||(f, g)||)^(1/(2n − 2β)).
 */
export function ntruPrimalDeltaReq(n: number, q: number, keyVariance: number, beta = HZK_PROTOCOL.estimators.primalBeta): number {
  const d = 2 * n;
  const target = Math.sqrt(d * keyVariance);
  return Math.exp((0.5 * Math.log(q) + 0.5 * Math.log(d / beta) - Math.log(target)) / (d - 2 * beta));
}

/**
 * ABD16 (Albrecht–Bai–Ducas, CRYPTO 2016, ePrint 2016/127) subfield screen: in a subfield L of degree d, every vector
 * of the subfield NTRU lattice shorter than q / ||(N f, N g)|| lies in the key sublattice; LLL's output is modelled as
 * δ^(2d)·det^(1/(2d)) = δ^(2d)·sqrt(q), so the attack needs δ ≤ (sqrt(q)/||(N f, N g)||)^(1/(2d)).
 * Returns the largest such δ over the proper subfields (the most favourable subfield), or null with no subfield.
 */
export function abdDeltaReq(q: number, subfields: readonly { deg: number; meanNormSq: number }[]): number | null {
  let best: number | null = null;
  for (const s of subfields) {
    if (!(s.meanNormSq > 0)) continue;
    const v = Math.exp((0.5 * Math.log(q) - 0.5 * Math.log(s.meanNormSq)) / (2 * s.deg));
    if (best === null || v > best) best = v;
  }
  return best;
}

/** Peikert compliance ratio (C10): r_min / peikertWidth, r_min = sqrt(2π)·σ_coeff / s_max(T) for a coefficient-
 *  spherical Gaussian of standard deviation σ_coeff, T the tweak matrix (coefficients of t·e from H-coordinates). */
export function complianceRatioCoefficient(sigmaCoeff: number, tweakSingularMax: number): number {
  return (Math.sqrt(2 * Math.PI) * sigmaCoeff) / tweakSingularMax / HZK_PROTOCOL.peikertWidth;
}
