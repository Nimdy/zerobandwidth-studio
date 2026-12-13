/**
 * The Schoenfeld enclosure of ψ(x) (P08, H-ARITH-1 candidate; card CARD-SCHOENFELD-INTERVAL).
 *
 * Source statement (theorem catalog `schoenfeld_strict_bound`, externally reported, not locally verified):
 *   ∀ x : ℝ, 73.2 ≤ x → |Chebyshev.psi x − x| < Real.sqrt x * Real.log x ^ 2 / (8 * Real.pi)
 * so for x ≥ 73.2 the interval [x − B(x), x + B(x)], B(x) = √x·ln²x/(8π), contains ψ(x). The finite algorithm is
 * O(1) interval operations: B is enclosed with outward rounding and the CANDIDATE interval is
 * [x − B_hi, x + B_hi], which is wider than the theorem's interval by at most one rounding unit on each side.
 *
 * Nothing here can produce an exact prime count: the width is 2B(x) = √x·ln²x/(4π), ≈ 15,188.8 at x = 10^6.
 */
import {
  type Interval,
  changePrec,
  div,
  fromInteger,
  fromRational,
  lnRational,
  mul,
  mulInt,
  pi,
  sqrt,
  square,
  toDecimalBounds,
  approx,
} from "./interval.ts";
import { psiAt, type PsiBlock, type PsiOptions } from "./psi.ts";

const ZERO = BigInt(0);

/** The theorem's threshold 73.2 = 366/5, as an exact rational. */
export const SCHOENFELD_THRESHOLD = { num: BigInt(366), den: BigInt(5) } as const;
/** The 8 of the theorem's 8π. Named so a transcription mutation of it is a one-token change. */
export const SCHOENFELD_PI_MULTIPLIER = 8;

export type EnclosureVerdict = "contained" | "violated" | "indeterminate" | "out_of_scope";
export type TheoremVerdict = "holds" | "fails" | "undecided" | "out_of_scope";

/** Is the rational x = num/den ≥ 73.2? (exact) */
export function inScope(num: bigint, den: bigint): boolean {
  return num * SCHOENFELD_THRESHOLD.den >= SCHOENFELD_THRESHOLD.num * den;
}

/** Outward enclosure of B(x) = √x·ln²x/(8π) for a rational x = num/den ≥ 1, at `prec` bits. */
export function schoenfeldBound(num: bigint | number, den: bigint | number, prec = 64): Interval {
  const n = BigInt(num);
  const d = BigInt(den);
  if (d <= ZERO || n < d) throw new RangeError("B(x) is enclosed here only for rational x ≥ 1");
  const w = prec + 16;
  const x = fromRational(n, d, w);
  const l = lnRational(n, d, w); // ≥ 0 for x ≥ 1, so square() is monotone here
  const numerator = mul(sqrt(x), square(l));
  const denominator = mulInt(pi(w), SCHOENFELD_PI_MULTIPLIER);
  return changePrec(div(numerator, denominator), prec);
}

export interface EnclosureCheck {
  x: number;
  verdict: EnclosureVerdict;
  /** Whether the theorem's strict inequality is certified at x (uses B_lo, the lower end of B's enclosure). */
  theoremAtX: TheoremVerdict;
  /** The candidate [x − B_hi, x + B_hi] and the control ψ(x) enclosure, both at `prec`. */
  candidate: Interval | null;
  psi: Interval;
  bound: Interval | null;
  prec: number;
}

/**
 * Compare the candidate enclosure at integer x with the exact ψ(x) enclosure (computed here unless given).
 *  contained     ψ-enclosure ⊆ candidate (certified: the candidate contains ψ(x))
 *  violated      ψ-enclosure ∩ candidate = ∅ (certified miss)
 *  indeterminate the enclosures partly overlap at this precision
 *  out_of_scope  x < 73.2: the theorem says nothing there
 */
export function checkEnclosure(x: number, options: { prec?: number; psi?: Interval; psiOptions?: PsiOptions } = {}): EnclosureCheck {
  if (!Number.isSafeInteger(x) || x < 1) throw new RangeError("x must be a positive integer");
  const prec = options.prec ?? 64;
  const psi = options.psi ? changePrec(options.psi, prec) : psiAt(x, { ...options.psiOptions, prec }).psi;
  if (!inScope(BigInt(x), BigInt(1))) return { x, verdict: "out_of_scope", theoremAtX: "out_of_scope", candidate: null, psi, bound: null, prec };
  const B = schoenfeldBound(x, 1, prec);
  const X = fromInteger(x, prec).lo;
  const candidate: Interval = { lo: X - B.hi, hi: X + B.hi, prec };
  let verdict: EnclosureVerdict;
  if (psi.lo >= candidate.lo && psi.hi <= candidate.hi) verdict = "contained";
  else if (psi.hi < candidate.lo || psi.lo > candidate.hi) verdict = "violated";
  else verdict = "indeterminate";
  let theoremAtX: TheoremVerdict;
  if (psi.lo > X - B.lo && psi.hi < X + B.lo) theoremAtX = "holds";
  else if (psi.lo >= X + B.hi || psi.hi <= X - B.hi) theoremAtX = "fails";
  else theoremAtX = "undecided";
  return { x, verdict, theoremAtX, candidate, psi, bound: B, prec };
}

export type BlockVerdict = "certified" | "indeterminate" | "out_of_scope";

export interface BlockCheck {
  verdict: BlockVerdict;
  /** Real-x coverage certified: [start, endExclusive). start = max(startQ, 73.2). */
  startNum: bigint;
  startDen: bigint;
  endExclusive: number;
  /** DISPLAY ONLY margins (positive = room left): start + B(start) − ψ_upper and ψ_lower − (end − B(m)). */
  upperMarginApprox: number;
  lowerMarginApprox: number;
}

/**
 * Certify the THEOREM for every real x in a sweep block [start, end): ψ is constant between prime powers and
 * nondecreasing, so on the block ψ(x) ∈ [L, U] with U = upper.hi and L = lower.lo (for a single-event block ψ is
 * the constant ψ(startQ), so L = upper.lo). Facts about B used (proved here):
 *   (i)  B is increasing for x > 1: d/dx √x·ln²x = ln x·(ln x + 4)/(2√x) > 0.
 *   (ii) B'(x) = (ln²x + 4·ln x)/(16π√x) < 1 for x ≥ 73.2: with t = ln x, g(t) = (t² + 4t)·e^(−t/2) has
 *        g'(t) = e^(−t/2)·(2t + 4 − (t² + 4t)/2), negative once t² > 8, so g is decreasing for t ≥ ln 73.2 ≈ 4.29,
 *        where g ≈ 4.17, i.e. B' ≤ 4.17/(16π) ≈ 0.083.
 * Sufficient conditions, both certified with B_lo:
 *   upper:  U < start + B_lo(start)                 ⇒ ψ(x) − x ≤ U − start < B(start) ≤ B(x)       (by i)
 *   lower:  end − L ≤ B_lo(m), m = max(start, end − 1) ⇒ for x ≥ m: x − ψ(x) < end − L ≤ B(m) ≤ B(x);
 *           for x < m: x − ψ(x) ≤ (end − L) − (end − x) ≤ B(m) − (end − x) < B(x), because
 *           B(m) − B(x) ≤ 0.083·(m − x) < end − x                                                (by ii)
 * Failing either is reported as indeterminate (block data cannot prove a violation; point checks can).
 */
export function checkBlock(block: PsiBlock, prec = 64): BlockCheck {
  const thr = SCHOENFELD_THRESHOLD;
  const endExclusive = block.endExclusive;
  if (!inScope(BigInt(endExclusive), BigInt(1))) {
    return { verdict: "out_of_scope", startNum: BigInt(block.startQ), startDen: BigInt(1), endExclusive, upperMarginApprox: 0, lowerMarginApprox: 0 };
  }
  const startIsThreshold = !inScope(BigInt(block.startQ), BigInt(1));
  const startNum = startIsThreshold ? thr.num : BigInt(block.startQ);
  const startDen = startIsThreshold ? thr.den : BigInt(1);
  const B = schoenfeldBound(startNum, startDen, prec);
  const S = fromRational(startNum, startDen, prec);
  const upper = changePrec(block.upper, prec);
  const lowerIv = changePrec(block.events === 1 ? block.upper : block.lower, prec);
  const E = fromInteger(endExclusive, prec).lo;
  // m = max(start, end − 1), compared exactly as rationals.
  const endMinus1 = BigInt(endExclusive - 1);
  const mIsStart = endMinus1 * startDen <= startNum;
  const Bm = mIsStart ? B : schoenfeldBound(endMinus1, 1, prec);
  const upperOk = upper.hi < S.lo + B.lo;
  const lowerOk = E - lowerIv.lo <= Bm.lo;
  const toNum = (v: bigint) => approx({ lo: v, hi: v, prec });
  return {
    verdict: upperOk && lowerOk ? "certified" : "indeterminate",
    startNum,
    startDen,
    endExclusive,
    upperMarginApprox: toNum(S.lo + B.lo - upper.hi),
    lowerMarginApprox: toNum(lowerIv.lo - (E - Bm.lo)),
  };
}

/** Decimal rendering of a check for reports (outward-rounded strings). */
export function describeCheck(c: EnclosureCheck, digits = 12): Record<string, unknown> {
  return {
    x: c.x,
    verdict: c.verdict,
    theoremAtX: c.theoremAtX,
    prec: c.prec,
    psi: toDecimalBounds(c.psi, digits),
    candidate: c.candidate ? toDecimalBounds(c.candidate, 6) : null,
    bound: c.bound ? toDecimalBounds(c.bound, 6) : null,
  };
}
