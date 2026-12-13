/**
 * Rigorous interval arithmetic on dyadic fixed point (P08, H-ARITH-1 / H-PRIM-1). Pure TS, BigInt only.
 *
 * An Interval { lo, hi, prec } denotes the closed real interval [lo · 2^-prec, hi · 2^-prec]. Every operation returns
 * an interval that PROVABLY contains the exact result of the operation applied to any points of its arguments:
 * lower endpoints are rounded toward −∞ (floor) and upper endpoints toward +∞ (ceil), never to nearest. Nothing here
 * touches IEEE floating point; `approx()` exists only for display and must never feed a certified comparison.
 *
 * Transcendental enclosures (each proof is in the comment of the function that implements it):
 *  - ln(q) for a positive rational q: argument reduction q = 2^k · r with r ∈ [2/3, 4/3], then
 *    ln r = 2·atanh(z), z = (r − 1)/(r + 1), |z| ≤ 1/5, by the power series of atanh with an explicit geometric
 *    remainder bound (see `oddSeries`). ln 2 = 2·atanh(1/3) by the same routine.
 *  - π by Machin's formula π = 16·atan(1/5) − 4·atan(1/239), each arctangent by its power series with the same
 *    explicit remainder bound.
 *  - √ by integer Newton iteration whose result is VERIFIED (r² ≤ n < (r + 1)²) before it is used.
 *
 * ES2017 target: no BigInt literals; constants are built with BigInt(…).
 */

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const THREE = BigInt(3);
const FOUR = BigInt(4);

/** Precision limits (bits). Above MAX_PREC the BigInt sizes stop being a sensible research budget. */
export const MIN_PREC = 0;
export const MAX_PREC = 1 << 16;

export interface Interval {
  readonly lo: bigint;
  readonly hi: bigint;
  /** Binary fraction bits: the interval is [lo·2^-prec, hi·2^-prec]. */
  readonly prec: number;
}

function checkPrec(prec: number): void {
  if (!Number.isInteger(prec) || prec < MIN_PREC || prec > MAX_PREC) throw new RangeError(`precision must be an integer in [${MIN_PREC}, ${MAX_PREC}] bits`);
}

function make(lo: bigint, hi: bigint, prec: number): Interval {
  if (lo > hi) throw new Error("interval invariant broken: lo > hi");
  return { lo, hi, prec };
}

function samePrec(a: Interval, b: Interval): number {
  if (a.prec !== b.prec) throw new RangeError("interval operands must share a precision; convert with changePrec first");
  return a.prec;
}

export function toBigInt(n: bigint | number): bigint {
  if (typeof n === "bigint") return n;
  if (!Number.isSafeInteger(n)) throw new RangeError("integer argument must be a safe integer or a bigint");
  return BigInt(n);
}

/** ⌊a / b⌋ for b ≠ 0 (BigInt `/` truncates toward zero, so the negative-quotient case is corrected). */
export function floorDiv(a: bigint, b: bigint): bigint {
  if (b === ZERO) throw new RangeError("division by zero");
  const q = a / b;
  return (a % b !== ZERO && (a < ZERO) !== (b < ZERO)) ? q - ONE : q;
}

/** ⌈a / b⌉ for b ≠ 0. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b === ZERO) throw new RangeError("division by zero");
  const q = a / b;
  return (a % b !== ZERO && (a < ZERO) === (b < ZERO)) ? q + ONE : q;
}

/** ⌊a · 2^-k⌋ (BigInt `>>` is an arithmetic shift, i.e. floor, also for negative a). */
export function floorShift(a: bigint, k: number): bigint {
  return a >> BigInt(k);
}

/** ⌈a · 2^-k⌉. */
export function ceilShift(a: bigint, k: number): bigint {
  return -((-a) >> BigInt(k));
}

export function bitLength(n: bigint): number {
  if (n < ZERO) n = -n;
  if (n === ZERO) return 0;
  return n.toString(2).length;
}

// ---------------------------------------------------------------------------------------------------------------
// Construction and conversion
// ---------------------------------------------------------------------------------------------------------------

/** The point interval of an integer. */
export function fromInteger(n: bigint | number, prec: number): Interval {
  checkPrec(prec);
  const v = toBigInt(n) << BigInt(prec);
  return make(v, v, prec);
}

/** The narrowest interval at `prec` containing num/den (den ≠ 0). */
export function fromRational(num: bigint | number, den: bigint | number, prec: number): Interval {
  checkPrec(prec);
  let n = toBigInt(num);
  let d = toBigInt(den);
  if (d === ZERO) throw new RangeError("zero denominator");
  if (d < ZERO) { n = -n; d = -d; }
  const scaled = n << BigInt(prec);
  return make(floorDiv(scaled, d), ceilDiv(scaled, d), prec);
}

/** Re-express at another precision, rounding outward (lower down, upper up). Increasing precision is exact. */
export function changePrec(a: Interval, prec: number): Interval {
  checkPrec(prec);
  if (prec === a.prec) return a;
  if (prec > a.prec) {
    const s = BigInt(prec - a.prec);
    return make(a.lo << s, a.hi << s, prec);
  }
  const k = a.prec - prec;
  return make(floorShift(a.lo, k), ceilShift(a.hi, k), prec);
}

// ---------------------------------------------------------------------------------------------------------------
// Field operations (directed rounding)
// ---------------------------------------------------------------------------------------------------------------

export function add(a: Interval, b: Interval): Interval {
  const p = samePrec(a, b);
  return make(a.lo + b.lo, a.hi + b.hi, p);
}

export function sub(a: Interval, b: Interval): Interval {
  const p = samePrec(a, b);
  return make(a.lo - b.hi, a.hi - b.lo, p);
}

export function neg(a: Interval): Interval {
  return make(-a.hi, -a.lo, a.prec);
}

/** Multiply by an exact integer k. */
export function mulInt(a: Interval, k: bigint | number): Interval {
  const m = toBigInt(k);
  return m >= ZERO ? make(a.lo * m, a.hi * m, a.prec) : make(a.hi * m, a.lo * m, a.prec);
}

/** Divide by an exact nonzero integer k, rounding outward. */
export function divInt(a: Interval, k: bigint | number): Interval {
  const m = toBigInt(k);
  if (m === ZERO) throw new RangeError("division by zero");
  return m > ZERO ? make(floorDiv(a.lo, m), ceilDiv(a.hi, m), a.prec) : make(floorDiv(a.hi, m), ceilDiv(a.lo, m), a.prec);
}

function minMax(values: readonly bigint[]): [bigint, bigint] {
  let lo = values[0];
  let hi = values[0];
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

/** a·b: the four endpoint products are exact at 2·prec; the extremes are rounded outward back to prec. */
export function mul(a: Interval, b: Interval): Interval {
  const p = samePrec(a, b);
  const [lo, hi] = minMax([a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi]);
  return make(floorShift(lo, p), ceilShift(hi, p), p);
}

/** a² (tighter than mul(a, a) when the interval straddles zero). */
export function square(a: Interval): Interval {
  const p = a.prec;
  if (a.lo >= ZERO) return make(floorShift(a.lo * a.lo, p), ceilShift(a.hi * a.hi, p), p);
  if (a.hi <= ZERO) return make(floorShift(a.hi * a.hi, p), ceilShift(a.lo * a.lo, p), p);
  const m = -a.lo > a.hi ? -a.lo : a.hi;
  return make(ZERO, ceilShift(m * m, p), p);
}

/** a/b for an interval b that excludes zero. Each endpoint quotient is (x·2^p)/y, floored for lo and ceiled for hi. */
export function div(a: Interval, b: Interval): Interval {
  const p = samePrec(a, b);
  if (b.lo <= ZERO && b.hi >= ZERO) throw new RangeError("divisor interval contains zero");
  const s = BigInt(p);
  const nums = [a.lo << s, a.hi << s];
  const dens = [b.lo, b.hi];
  const lows: bigint[] = [];
  const highs: bigint[] = [];
  for (const n of nums) for (const d of dens) { lows.push(floorDiv(n, d)); highs.push(ceilDiv(n, d)); }
  return make(minMax(lows)[0], minMax(highs)[1], p);
}

// ---------------------------------------------------------------------------------------------------------------
// Square root
// ---------------------------------------------------------------------------------------------------------------

/**
 * ⌊√n⌋ for n ≥ 0 by Newton's iteration from an over-estimate x₀ = 2^⌈bits/2⌉ ≥ √n: the iterates
 * x ← ⌊(x + ⌊n/x⌋)/2⌋ decrease monotonically while x > ⌊√n⌋ and stop at ⌊√n⌋. The result is then VERIFIED by
 * r² ≤ n < (r+1)², so the returned value never rests on the convergence argument alone.
 */
export function isqrtFloor(n: bigint): bigint {
  if (n < ZERO) throw new RangeError("square root of a negative integer");
  if (n < TWO) return n;
  let x = ONE << BigInt(Math.ceil(bitLength(n) / 2));
  for (;;) {
    const y = (x + n / x) >> ONE;
    if (y >= x) break;
    x = y;
  }
  if (!(x * x <= n && (x + ONE) * (x + ONE) > n)) throw new Error("isqrt verification failed");
  return x;
}

export function isqrtCeil(n: bigint): bigint {
  const r = isqrtFloor(n);
  return r * r === n ? r : r + ONE;
}

/** √a for a ≥ 0: √(lo·2^-p) = √(lo·2^p)·2^-p, so lo' = ⌊√(lo·2^p)⌋ and hi' = ⌈√(hi·2^p)⌉. */
export function sqrt(a: Interval): Interval {
  if (a.lo < ZERO) throw new RangeError("sqrt of an interval with a negative part");
  const s = BigInt(a.prec);
  return make(isqrtFloor(a.lo << s), isqrtCeil(a.hi << s), a.prec);
}

// ---------------------------------------------------------------------------------------------------------------
// Power series with explicit remainder: atanh and atan
// ---------------------------------------------------------------------------------------------------------------

/** A nonnegative exact rational n/d with d > 0. */
export interface Rational {
  readonly n: bigint;
  readonly d: bigint;
}

/** Number of series terms taken by the last `oddSeries` call (instrumentation for the cost model only). */
export let lastSeriesTerms = 0;

/**
 * Encloses S(z) = Σ_{i≥0} s_i · z^{2i+1}/(2i+1) at working precision w, for 0 ≤ zLo ≤ z ≤ zHi < 1, where
 * s_i = 1 (atanh, `alternating` false) or s_i = (−1)^i (atan, `alternating` true; then zLo must equal zHi).
 *
 * Series: atanh z = Σ z^{2i+1}/(2i+1) and atan z = Σ (−1)^i z^{2i+1}/(2i+1), |z| < 1 (DLMF §4.37 / §4.24 power
 * series; equation numbers not re-checked here — the proof below does not depend on them beyond these identities).
 *
 * Remainder (proved here, no citation needed): after terms i = 0..j, the tail in absolute value is at most
 *   Σ_{i>j} z^{2i+1}/(2i+1) ≤ z^{2j+3}/(2j+3) · Σ_{m≥0} z^{2m} = z^{2j+3} / ((2j+3)(1 − z²)),
 * a geometric majorant valid for every 0 ≤ z < 1, alternating or not. It is evaluated at zHi (it is increasing in z).
 * For atanh every term is positive, so the tail lies in [0, R]; for atan it lies in [−R, R].
 *
 * Rounding: P_j encloses z^{2j+1}·2^w, with P_lo updated by ⌊P_lo·a²/b²⌋ (a/b = zLo) and P_hi by ⌈P_hi·a²/b²⌉
 * (a/b = zHi); each term is ⌊P_lo/k⌋ / ⌈P_hi/k⌉. Monotonicity of every term in z makes [Σ t(zLo), Σ t(zHi) + R]
 * an enclosure of atanh over the whole z-interval.
 */
export function oddSeries(zLo: Rational, zHi: Rational, w: number, alternating: boolean): [bigint, bigint] {
  if (zLo.n < ZERO || zLo.d <= ZERO || zHi.n < ZERO || zHi.d <= ZERO) throw new RangeError("series argument must be a nonnegative rational");
  if (zHi.n >= zHi.d) throw new RangeError("series argument must be < 1");
  if (zLo.n * zHi.d > zHi.n * zLo.d) throw new RangeError("zLo must not exceed zHi");
  if (alternating && (zLo.n !== zHi.n || zLo.d !== zHi.d)) throw new RangeError("the alternating series needs an exact argument");
  const s = BigInt(w);
  let pLo = floorDiv(zLo.n << s, zLo.d);
  let pHi = ceilDiv(zHi.n << s, zHi.d);
  const aLo2 = zLo.n * zLo.n;
  const bLo2 = zLo.d * zLo.d;
  const aHi2 = zHi.n * zHi.n;
  const bHi2 = zHi.d * zHi.d;
  const gap = bHi2 - aHi2; // > 0 because zHi < 1
  let sLo = ZERO;
  let sHi = ZERO;
  let rem = ZERO;
  for (let j = 0; ; j++) {
    if (j > 1000000) throw new Error("series did not converge within its iteration guard");
    const k = BigInt(2 * j + 1);
    const tLo = floorDiv(pLo, k);
    const tHi = ceilDiv(pHi, k);
    if (!alternating || j % 2 === 0) { sLo += tLo; sHi += tHi; } else { sLo -= tHi; sHi -= tLo; }
    pLo = floorDiv(pLo * aLo2, bLo2);
    pHi = ceilDiv(pHi * aHi2, bHi2);
    rem = ceilDiv(pHi * bHi2, (k + TWO) * gap);
    if (rem <= ONE) { lastSeriesTerms = j + 1; break; }
  }
  return alternating ? [sLo - rem, sHi + rem] : [sLo, sHi + rem];
}

// ---------------------------------------------------------------------------------------------------------------
// ln 2, π, ln of a positive rational
// ---------------------------------------------------------------------------------------------------------------

const LN2_CACHE = new Map<number, [bigint, bigint]>();
const PI_CACHE = new Map<number, Interval>();

/** ln 2 = 2·atanh(1/3) (since (1 + 1/3)/(1 − 1/3) = 2), scaled by 2^w, as [lo, hi]. */
function ln2Scaled(w: number): [bigint, bigint] {
  const hit = LN2_CACHE.get(w);
  if (hit) return hit;
  const third = { n: ONE, d: THREE };
  const [lo, hi] = oddSeries(third, third, w, false);
  const out: [bigint, bigint] = [lo * TWO, hi * TWO];
  if (LN2_CACHE.size > 64) LN2_CACHE.clear();
  LN2_CACHE.set(w, out);
  return out;
}

export function ln2(prec: number): Interval {
  checkPrec(prec);
  const w = prec + 8;
  const [lo, hi] = ln2Scaled(w);
  return changePrec(make(lo, hi, w), prec);
}

/**
 * π by Machin's formula π/4 = 4·atan(1/5) − atan(1/239) (Machin 1706; verifiable from tan(4·atan(1/5)) = 120/119
 * and the tangent subtraction formula). Each atan(1/m) is enclosed by `oddSeries` with its proved remainder bound.
 */
export function pi(prec: number): Interval {
  checkPrec(prec);
  const hit = PI_CACHE.get(prec);
  if (hit) return hit;
  const w = prec + 8;
  const fifth = { n: ONE, d: BigInt(5) };
  const inv239 = { n: ONE, d: BigInt(239) };
  const [a5lo, a5hi] = oddSeries(fifth, fifth, w, true);
  const [a239lo, a239hi] = oddSeries(inv239, inv239, w, true);
  const sixteen = BigInt(16);
  const out = changePrec(make(sixteen * a5lo - FOUR * a239hi, sixteen * a5hi - FOUR * a239lo, w), prec);
  if (PI_CACHE.size > 64) PI_CACHE.clear();
  PI_CACHE.set(prec, out);
  return out;
}

/** Above this many bits in the reduced argument, z is first enclosed by a dyadic interval to keep the series cheap. */
const EXACT_Z_MAX_BITS = 192;

export interface LnParts {
  /** ln(num/den) ∈ k·ln 2 + [lo, hi]·2^-w. */
  k: bigint;
  lo: bigint;
  hi: bigint;
  w: number;
}

/**
 * Argument reduction for ln(num/den), num, den > 0: choose k and A/B = (num/den)·2^-k with A/B ∈ [2/3, 4/3]; then
 * ln(A/B) = 2·atanh(z) with z = (A − B)/(A + B) ∈ [−1/5, 1/7] (atanh is odd, so a negative z is handled by symmetry).
 * The remainder bound of `oddSeries` then gives at least log2(25) ≈ 4.6 bits per term.
 */
export function lnParts(num: bigint, den: bigint, w: number): LnParts {
  if (num <= ZERO || den <= ZERO) throw new RangeError("ln needs a positive rational");
  checkPrec(w);
  let k = bitLength(num) - bitLength(den);
  let A = k < 0 ? num << BigInt(-k) : num;
  let B = k > 0 ? den << BigInt(k) : den;
  // Now A/B ∈ (1/2, 2). Move it into [2/3, 4/3].
  while (THREE * A > FOUR * B) { B <<= ONE; k += 1; }
  while (THREE * A < TWO * B) { A <<= ONE; k -= 1; }
  const negative = A < B;
  let zn = negative ? B - A : A - B;
  let zd = A + B;
  let zLo: Rational;
  let zHi: Rational;
  if (bitLength(zd) > EXACT_Z_MAX_BITS) {
    // Enclose z by a dyadic interval at w + 16 bits: zLo = ⌊z·2^m⌋/2^m ≤ z ≤ ⌈z·2^m⌉/2^m = zHi.
    const m = w + 16;
    const scale = ONE << BigInt(m);
    zLo = { n: floorDiv(zn << BigInt(m), zd), d: scale };
    zHi = { n: ceilDiv(zn << BigInt(m), zd), d: scale };
  } else {
    zLo = { n: zn, d: zd };
    zHi = zLo;
  }
  if (zn === ZERO) return { k: BigInt(k), lo: ZERO, hi: ZERO, w };
  const [lo, hi] = oddSeries(zLo, zHi, w, false);
  // ln r = 2·atanh(z); for negative z the enclosure flips.
  return negative
    ? { k: BigInt(k), lo: -TWO * hi, hi: -TWO * lo, w }
    : { k: BigInt(k), lo: TWO * lo, hi: TWO * hi, w };
}

/** Combine k·ln 2 with a parts enclosure, at the parts' working precision. */
export function lnFromParts(parts: LnParts): Interval {
  const [l2lo, l2hi] = ln2Scaled(parts.w);
  const k = parts.k;
  const lo = (k >= ZERO ? k * l2lo : k * l2hi) + parts.lo;
  const hi = (k >= ZERO ? k * l2hi : k * l2lo) + parts.hi;
  return make(lo, hi, parts.w);
}

/** ln(num/den) for a positive rational, enclosed at `prec` bits. */
export function lnRational(num: bigint | number, den: bigint | number, prec: number): Interval {
  checkPrec(prec);
  const n = toBigInt(num);
  const d = toBigInt(den);
  const kBits = Math.abs(bitLength(n) - bitLength(d)) + 1;
  const w = prec + 24 + bitLength(BigInt(kBits));
  return changePrec(lnFromParts(lnParts(n, d, w)), prec);
}

// ---------------------------------------------------------------------------------------------------------------
// Certified comparisons and display
// ---------------------------------------------------------------------------------------------------------------

/** Does the interval contain the exact rational num/den (den > 0)? lo·den ≤ num·2^p ≤ hi·den. */
export function containsRational(a: Interval, num: bigint, den: bigint): boolean {
  if (den <= ZERO) throw new RangeError("den must be positive");
  const scaled = num << BigInt(a.prec);
  return a.lo * den <= scaled && scaled <= a.hi * den;
}

/** Parse a decimal string ("-12.3400") as an exact rational. */
export function parseDecimal(text: string): Rational & { negative: boolean } {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) throw new RangeError("not a plain decimal string");
  const frac = m[3] ?? "";
  const n = BigInt(m[2] + frac);
  const d = BigInt("1" + "0".repeat(frac.length));
  return { n: m[1] ? -n : n, d, negative: m[1] === "-" };
}

export function containsDecimal(a: Interval, text: string): boolean {
  const q = parseDecimal(text);
  return containsRational(a, q.n, q.d);
}

/** Decimal string of v·2^-prec with `digits` fractional digits, rounded in the given direction. */
export function scaledToDecimal(v: bigint, prec: number, digits: number, direction: "floor" | "ceil"): string {
  const ten = BigInt(10);
  let scale = ONE;
  for (let i = 0; i < digits; i++) scale *= ten;
  const num = v * scale;
  const q = direction === "floor" ? floorShift(num, prec) : ceilShift(num, prec);
  const negative = q < ZERO;
  const absQ = negative ? -q : q;
  const s = absQ.toString().padStart(digits + 1, "0");
  const intPart = s.slice(0, s.length - digits);
  const fracPart = s.slice(s.length - digits);
  return `${negative ? "-" : ""}${intPart}${digits > 0 ? "." + fracPart : ""}`;
}

/** Outward-rounded decimal endpoints, safe to print as an enclosure. */
export function toDecimalBounds(a: Interval, digits: number): { lo: string; hi: string } {
  return { lo: scaledToDecimal(a.lo, a.prec, digits, "floor"), hi: scaledToDecimal(a.hi, a.prec, digits, "ceil") };
}

/** Width hi − lo as an exact dyadic, returned as an outward (upper) decimal string. */
export function widthDecimal(a: Interval, digits: number): string {
  return scaledToDecimal(a.hi - a.lo, a.prec, digits, "ceil");
}

/** DISPLAY ONLY: a float near the interval's midpoint. Never use for a certified decision. */
export function approx(a: Interval): number {
  const mid = (a.lo + a.hi) / TWO;
  const shift = Math.max(0, bitLength(mid) - 60);
  return Number(mid >> BigInt(shift)) * Math.pow(2, shift - a.prec);
}

/** Certified a < b (every point of a below every point of b). */
export function certainlyLess(a: Interval, b: Interval): boolean {
  samePrec(a, b);
  return a.hi < b.lo;
}
