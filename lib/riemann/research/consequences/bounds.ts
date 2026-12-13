/**
 * Certified comparisons against the explicit bounds of the P08 follow-on experiments (H-NQR-1, H-GAP-1, H-APR-1).
 *
 * Every bound is a real number built from logarithms and square roots; it is enclosed with the outward-rounded
 * interval arithmetic of ../arith/interval.ts and compared with an exact integer. A comparison is decided only when the
 * whole enclosure lies on one side; otherwise precision climbs the frozen ladder, and a comparison still undecided at
 * the top is reported as "undecided" — never as a pass. Floating point appears only in the *Approx display values.
 */
import { type Interval, approx, divInt, fromInteger, lnRational, mul, mulInt, sqrt, square, toDecimalBounds } from "../arith/interval.ts";
import { schoenfeldBound } from "../arith/schoenfeld.ts";

export type BoundVerdict = "within_bound" | "bound_violated" | "undecided";

export interface BoundComparison {
  verdict: BoundVerdict;
  /** The precision (bits) at which the verdict was decided, or the last one tried. */
  prec: number;
  /** Outward decimal enclosure of the bound, 6 places. */
  bound: { lo: string; hi: string };
  /** DISPLAY ONLY. */
  boundApprox: number;
}

const ladderOf = (ladder: readonly number[]) => (ladder.length ? ladder : [64]);

/**
 * strict = true: decide value < bound; strict = false: decide value ≤ bound. `enclose(prec)` must return an outward
 * enclosure of the bound at `prec` bits.
 */
export function compareWithBound(value: bigint | number, enclose: (prec: number) => Interval, strict: boolean, ladder: readonly number[]): BoundComparison {
  const v = BigInt(value);
  let last: { I: Interval; prec: number } | null = null;
  for (const prec of ladderOf(ladder)) {
    const I = enclose(prec);
    const scaled = v << BigInt(prec);
    last = { I, prec };
    const within = strict ? scaled < I.lo : scaled <= I.lo;
    const violated = strict ? scaled >= I.hi : scaled > I.hi;
    if (within || violated) return { verdict: within ? "within_bound" : "bound_violated", prec, bound: toDecimalBounds(I, 6), boundApprox: approx(I) };
  }
  return { verdict: "undecided", prec: last!.prec, bound: toDecimalBounds(last!.I, 6), boundApprox: approx(last!.I) };
}

/** ⌊lower end⌋ of an enclosure: every integer ≤ this is certainly ≤ the bound (and < it when the bound is irrational). */
export function floorOfLower(I: Interval): bigint {
  return I.lo >> BigInt(I.prec);
}

// ── H-NQR-1: (log q)² ────────────────────────────────────────────────────────────────────────────────────────────

export function logSquared(q: bigint | number, prec: number): Interval {
  // log q ≥ 0 for q ≥ 1, so square() is monotone here.
  return reduce(square(lnRational(q, 1, prec + 8)), prec);
}

/** Bach's 2·(log q)², as restated by LLS (provisional; display ratio only). */
export function twiceLogSquared(q: bigint | number, prec: number): Interval {
  return mulInt(logSquared(q, prec), 2);
}

// ── H-GAP-1: W(x) = (22/25)·√x·log x ─────────────────────────────────────────────────────────────────────────────

export function cmsWindow(x: bigint | number, prec: number, numerator = 22, denominator = 25): Interval {
  const w = prec + 8;
  const value = divInt(mulInt(mul(sqrt(fromInteger(x, w)), lnRational(x, 1, w)), numerator), denominator);
  return reduce(value, prec);
}

/**
 * The number of integers m in (x, y] of the form r^k with r ≥ 2 and k ≥ 2, counted once PER EXPONENT k (so an m that
 * is a power for several k counts several times): an over-count of the prime powers p^k, k ≥ 2, in (x, y].
 */
export function perfectPowerOvercount(x: number, y: number): number {
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 1 || y < x) throw new RangeError("need integers 1 ≤ x ≤ y");
  let n = 0;
  for (let k = 2; Math.pow(2, k) <= y; k++) n += iroot(y, k) - iroot(x, k);
  return n;
}

/** ⌊n^(1/k)⌋ exactly, for a safe integer n ≥ 0 and k ≥ 1 (a float guess corrected with exact BigInt powers). */
export function iroot(n: number, k: number): number {
  if (!Number.isSafeInteger(n) || n < 0 || !Number.isInteger(k) || k < 1) throw new RangeError("iroot domain");
  if (n < 2 || k === 1) return n;
  const N = BigInt(n);
  const K = BigInt(k);
  let r = Math.floor(Math.pow(n, 1 / k));
  while (r > 0 && BigInt(r) ** K > N) r--;
  while (BigInt(r + 1) ** K <= N) r++;
  return r;
}

export interface DerivedWindow {
  /** The certified h: a prime lies in (x, x + h]. */
  h: number;
  iterations: number;
  /** Perfect-power over-count used at the certified h. */
  powers: number;
}

/**
 * The window DERIVED HERE from the catalog's strict Schoenfeld bound (card CARD-CMS-GAP):
 *
 *   for real x ≥ 73.2 and h > 0, ψ(x+h) − ψ(x) > (x + h − B(x+h)) − (x + B(x)) = h − B(x) − B(x+h),
 *   and the prime powers p^k, k ≥ 2, in (x, x+h] contribute at most log(x+h)·N(x, h) to that difference
 *   (N = perfectPowerOvercount, each such p^k being some r^k and log p ≤ log(x+h)). So if
 *   h ≥ B(x) + B(x+h) + log(x+h)·N(x, h), the primes in (x, x+h] contribute a positive amount: one exists.
 *
 * h is found by iterating h ← ⌈upper(B(x) + B(x+h) + log(x+h)·N)⌉ from ⌈2·B(x)⌉; the right side is nondecreasing in h,
 * so the iteration is monotone and stops at the first h that satisfies the inequality with outward-rounded terms.
 * Defined for integers x ≥ 74 (≥ 73.2).
 */
export function schoenfeldDerivedWindow(x: number, prec = 64): DerivedWindow {
  if (!Number.isSafeInteger(x) || x < 74) throw new RangeError("the derived window is defined for integers x ≥ 74");
  const Bx = schoenfeldBound(x, 1, prec);
  const ceilScaled = (v: bigint) => Number(-((-v) >> BigInt(prec)));
  let h = Math.max(1, ceilScaled(Bx.hi * BigInt(2)));
  for (let i = 1; i <= 64; i++) {
    const y = x + h;
    const Bxh = schoenfeldBound(y, 1, prec);
    const L = lnRational(y, 1, prec);
    const N = perfectPowerOvercount(x, y);
    const need = ceilScaled(Bx.hi + Bxh.hi + BigInt(N) * L.hi);
    if (need <= h) return { h, iterations: i, powers: N };
    h = need;
  }
  throw new Error("derived window iteration did not settle within 64 steps");
}

// ── H-APR-1: (φ(q)·log q)² ──────────────────────────────────────────────────────────────────────────────────────

export function aprBound(q: number, phi: number, prec: number): Interval {
  const w = prec + 8;
  return reduce(square(mulInt(lnRational(q, 1, w), phi)), prec);
}

/** Bach–Sorenson's 2·(q·log q)², as restated by LLS (provisional; display ratio only). */
export function bachSorensonBound(q: number, prec: number): Interval {
  const w = prec + 8;
  return reduce(mulInt(square(mulInt(lnRational(q, 1, w), q)), 2), prec);
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────

function reduce(a: Interval, prec: number): Interval {
  if (a.prec === prec) return a;
  const k = BigInt(a.prec - prec);
  return { lo: a.lo >> k, hi: -((-a.hi) >> k), prec };
}
