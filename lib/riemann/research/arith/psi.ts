/**
 * Certified Chebyshev ψ(x) and exact π(x) by a segmented sieve of prime powers (P08, H-ARITH-1 control).
 *
 * ψ(x) = Σ_{p^k ≤ x} ln p = Σ_p m_p·ln p with m_p = ⌊log_p x⌋ (von Mangoldt sum; for real x it equals ψ(⌊x⌋)).
 * The control is EXACT in the sense MATH-008 asks for: the set of prime powers up to x and every multiplicity are
 * exact integers, and the only non-integer step — the logarithms — is enclosed with directed rounding by
 * interval.ts. ψ(x) itself is transcendental, so "exact" means a certified enclosure whose width is set by the
 * precision parameter (2^-prec-scale at the default 64 bits), never a floating-point sum.
 *
 * Two enclosure routes that must agree (tests compare them):
 *  - `psiPerPrime`: Σ m_p·[ln p] exactly as the definition reads, one logarithm per prime. Simple, slow.
 *  - `sweepPsi`: the same sum computed as ln of products of consecutive prime-power contributions,
 *    ln Π p = Σ ln p, one logarithm per chunk of about `chunkBits` bits. The product is an exact integer, so the
 *    identity is exact and only the logarithm is enclosed. Its argument reduction contributes an exact integer
 *    k·ln 2 per chunk, accumulated as one integer K and multiplied by a single [ln 2] at the end.
 *
 * Memory: one odd-only segment of `segmentSize` bytes, the base primes ≤ √limit, and the prime powers p^k ≤ limit
 * with k ≥ 2 (about π(√limit)·log₂(limit) entries). Nothing scales with the limit itself.
 */
import {
  type Interval,
  bitLength,
  changePrec,
  lnFromParts,
  lnParts,
  lnRational,
  add,
  mulInt,
} from "./interval.ts";

const ZERO = BigInt(0);
const ONE = BigInt(1);

/** Configured upper limit for x (integer). Beyond 2^40 the Number index arithmetic below is no longer exact enough. */
export const PSI_MAX_LIMIT = 2 ** 40;

export interface PsiOptions {
  /** Result precision in bits (default 64). Logs are accumulated at prec + 40 bits and rounded outward at the end. */
  prec?: number;
  /** Odd-only segment size in bytes (default 2^18 = 256 KiB, covering 2^19 integers per segment). */
  segmentSize?: number;
  /** A chunk's product is logged once it reaches this many bits (default 1024). */
  chunkBits?: number;
  /** Below this x every prime power is its own chunk (exact per-prime-power enclosures; default 0). */
  perEventUpTo?: number;
}

export interface PsiState {
  /** Enclosure of ψ at the current position, at the result precision. */
  psi: Interval;
  /** Exact π at the current position. */
  primeCount: number;
  /** Exact number of prime powers p^k (k ≥ 1) at the current position. */
  primePowerCount: number;
}

export interface PsiPointRecord extends PsiState {
  x: number;
  /** Sweep time (ns) spent reaching x, excluding time spent inside callbacks. */
  sweepNs: bigint;
}

/**
 * One block of real-x coverage: for every real x in [startQ, endExclusive), ψ(x) lies in
 * [lower.lo, upper.hi] (lower = enclosure of ψ just before startQ's contribution, upper = after the block's last
 * contribution). startQ is the block's first prime power; endExclusive is the next prime power, or limit + 1.
 */
export interface PsiBlock {
  startQ: number;
  endExclusive: number;
  lower: Interval;
  upper: Interval;
  events: number;
}

export interface SweepArgs extends PsiOptions {
  limit: number;
  /** Ascending integer checkpoints ≤ limit at which onPoint receives the exact state ψ(x), π(x). */
  points?: readonly number[];
  onPoint?: (rec: PsiPointRecord) => void | "stop";
  onBlock?: (block: PsiBlock) => void | "stop";
  /** Polled once per segment; returning true stops the sweep (budget). */
  shouldStop?: () => boolean;
}

export interface SweepResult extends PsiState {
  /** Position reached: equals limit unless stopped, else the last prime power included. */
  reached: number;
  stopped: boolean;
  logEvaluations: number;
  sweepNs: bigint;
}

function checkLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > PSI_MAX_LIMIT) throw new RangeError(`limit must be an integer in [1, ${PSI_MAX_LIMIT}]`);
}

/** All primes ≤ n by a simple sieve of Eratosthenes (used for base primes ≤ √limit and for small references). */
export function simpleSieve(n: number): Uint8Array {
  const isPrime = new Uint8Array(n + 1);
  if (n >= 2) isPrime.fill(1, 2);
  for (let i = 2; i * i <= n; i++) {
    if (isPrime[i]) for (let j = i * i; j <= n; j += i) isPrime[j] = 0;
  }
  return isPrime;
}

export function primesUpTo(n: number): number[] {
  const s = simpleSieve(n);
  const out: number[] = [];
  for (let i = 2; i <= n; i++) if (s[i]) out.push(i);
  return out;
}

/** Exact π(x) by the same segmented sieve (no logarithms). */
export function primeCount(x: number, segmentSize = 1 << 18): number {
  let count = 0;
  segmentedPrimes(x, segmentSize, () => { count++; });
  return count;
}

/**
 * Calls onPrime for every prime ≤ limit in increasing order. Odd-only segments; 2 is reported first.
 * Returns false if `shouldStop` interrupted it.
 */
export function segmentedPrimes(limit: number, segmentSize: number, onPrime: (p: number) => void, shouldStop?: () => boolean, onSegmentEnd?: (hiExclusive: number) => void): boolean {
  checkLimit(limit);
  if (!Number.isInteger(segmentSize) || segmentSize < 1024 || segmentSize > 1 << 26) throw new RangeError("segmentSize must be 1 KiB – 64 MiB");
  if (limit < 2) return true;
  onPrime(2);
  const root = Math.floor(Math.sqrt(limit)) + 1;
  const base = primesUpTo(root).filter((p) => p !== 2);
  const seg = new Uint8Array(segmentSize);
  // Segment covers odd numbers lo, lo+2, …, lo + 2·(segmentSize−1).
  for (let lo = 3; lo <= limit; lo += 2 * segmentSize) {
    if (shouldStop && shouldStop()) return false;
    const hiOdd = Math.min(lo + 2 * (segmentSize - 1), limit % 2 === 1 ? limit : limit - 1);
    const len = Math.floor((hiOdd - lo) / 2) + 1;
    seg.fill(1, 0, len);
    for (const p of base) {
      const pp = p * p;
      if (pp > hiOdd) break;
      let start = pp >= lo ? pp : Math.ceil(lo / p) * p;
      if (start % 2 === 0) start += p;
      for (let j = (start - lo) / 2; j < len; j += p) seg[j] = 0;
    }
    for (let i = 0; i < len; i++) if (seg[i]) onPrime(lo + 2 * i);
    if (onSegmentEnd) onSegmentEnd(hiOdd + 1);
  }
  return true;
}

/** Prime powers p^k ≤ limit with k ≥ 2, ascending, as [q, p] pairs. */
export function higherPrimePowers(limit: number): Array<[number, number]> {
  checkLimit(limit);
  const out: Array<[number, number]> = [];
  for (const p of primesUpTo(Math.floor(Math.sqrt(limit)) + 1)) {
    let q = p * p;
    while (q <= limit) { out.push([q, p]); q *= p; }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/**
 * Sweep ψ over [1, limit] in one pass. Every checkpoint in `points` gets the exact state at x; blocks give real-x
 * coverage (see PsiBlock). Chunks close at checkpoints, at `chunkBits`, and at every event below `perEventUpTo`.
 */
export function sweepPsi(args: SweepArgs): SweepResult {
  const { limit } = args;
  checkLimit(limit);
  const prec = args.prec ?? 64;
  const w = prec + 40;
  const segmentSize = args.segmentSize ?? 1 << 18;
  const chunkBits = args.chunkBits ?? 1024;
  const perEventUpTo = args.perEventUpTo ?? 0;
  const points = args.points ?? [];
  for (let i = 0; i < points.length; i++) {
    const x = points[i];
    if (!Number.isSafeInteger(x) || x < 1 || x > limit || (i > 0 && x <= points[i - 1])) throw new RangeError("points must be strictly ascending integers in [1, limit]");
  }

  // Accumulators at working precision w: ψ ∈ K·[ln 2] + [partLo, partHi].
  let K = ZERO;
  let partLo = ZERO;
  let partHi = ZERO;
  let primes = 0;
  let powers = 0;
  let logs = 0;
  // Current chunk: exact product = bigProd · smallProd.
  let bigProd = ONE;
  let smallProd = 1;
  let chunkLog2 = 0;
  let chunkEvents = 0;
  let chunkStartQ = 0;
  let lastEvent = 0;

  let stopped = false;
  let callbackNs = ZERO;
  const t0 = process.hrtime.bigint();
  const now = () => process.hrtime.bigint();

  const state = (): Interval => {
    const ln2Part = lnFromParts({ k: K, lo: partLo, hi: partHi, w });
    return changePrec(ln2Part, prec);
  };

  // Blocks are emitted one event late, when the next prime power (their exclusive end) is known.
  let pendingBlock: { startQ: number; lower: Interval; upper: Interval; events: number } | null = null;
  let lastClosedUpper: Interval | null = null;
  const emitPending = (endExclusive: number): void => {
    if (!pendingBlock || !args.onBlock) { pendingBlock = null; return; }
    const tc = now();
    const r = args.onBlock({ ...pendingBlock, endExclusive });
    callbackNs += now() - tc;
    pendingBlock = null;
    if (r === "stop") stopped = true;
  };

  const flush = (): void => {
    if (chunkEvents === 0) return;
    const lower = args.onBlock ? (lastClosedUpper ?? state()) : null;
    const prod = bigProd * BigInt(smallProd);
    const parts = lnParts(prod, ONE, w);
    logs++;
    K += parts.k;
    partLo += parts.lo;
    partHi += parts.hi;
    if (args.onBlock && lower) {
      const upper = state();
      pendingBlock = { startQ: chunkStartQ, lower, upper, events: chunkEvents };
      lastClosedUpper = upper;
    }
    bigProd = ONE;
    smallProd = 1;
    chunkLog2 = 0;
    chunkEvents = 0;
  };

  let pointIdx = 0;
  const emitPointsBelow = (q: number): void => {
    // Report every checkpoint x < q: no prime power lies in (last event, x], so the state is exact at x.
    while (pointIdx < points.length && points[pointIdx] < q && !stopped) {
      flush();
      const x = points[pointIdx++];
      if (args.onPoint) {
        const tc = now();
        const r = args.onPoint({ x, psi: state(), primeCount: primes, primePowerCount: powers, sweepNs: now() - t0 - callbackNs });
        callbackNs += now() - tc;
        if (r === "stop") stopped = true;
      }
    }
  };

  const onEvent = (q: number, p: number, isPrime: boolean): void => {
    if (stopped) return;
    emitPointsBelow(q);
    if (stopped) return;
    if (pendingBlock) emitPending(q);
    if (stopped) return;
    if (chunkEvents === 0) chunkStartQ = q;
    lastEvent = q;
    if (smallProd * p <= MAX_SAFE) smallProd *= p;
    else { bigProd *= BigInt(smallProd); smallProd = p; }
    chunkLog2 += Math.log2(p);
    chunkEvents++;
    powers++;
    if (isPrime) primes++;
    if (q < perEventUpTo || chunkLog2 >= chunkBits) flush();
  };

  const powersList = higherPrimePowers(limit);
  let powIdx = 0;
  const completed = segmentedPrimes(
    limit,
    segmentSize,
    (p) => {
      while (powIdx < powersList.length && powersList[powIdx][0] < p) { const [q, b] = powersList[powIdx++]; onEvent(q, b, false); }
      onEvent(p, p, true);
    },
    () => stopped || (args.shouldStop ? args.shouldStop() : false),
  );
  if (completed && !stopped) {
    while (powIdx < powersList.length && !stopped) { const [q, b] = powersList[powIdx++]; onEvent(q, b, false); }
    emitPointsBelow(limit + 1);
    flush();
    if (pendingBlock) emitPending(limit + 1);
  }
  return {
    psi: (flush(), state()),
    primeCount: primes,
    primePowerCount: powers,
    reached: completed && !stopped ? limit : lastEvent,
    stopped: !completed || stopped,
    logEvaluations: logs,
    sweepNs: now() - t0 - callbackNs,
  };
}

/** ψ(x) and π(x) at one integer x (a sweep with no checkpoints). */
export function psiAt(x: number, options: PsiOptions = {}): PsiState & { logEvaluations: number; sweepNs: bigint } {
  const r = sweepPsi({ ...options, limit: x });
  return { psi: r.psi, primeCount: r.primeCount, primePowerCount: r.primePowerCount, logEvaluations: r.logEvaluations, sweepNs: r.sweepNs };
}

/**
 * The literal definition: Σ_{p ≤ x} m_p·[ln p], m_p = #{k ≥ 1 : p^k ≤ x}, one logarithm per prime. An independent
 * route for tests (different grouping, different argument reductions); for small x only.
 */
export function psiPerPrime(x: number, prec = 64): Interval {
  checkLimit(x);
  if (x > 10_000_000) throw new RangeError("psiPerPrime is a small-x reference");
  const w = prec + 32;
  let acc: Interval | null = null;
  for (const p of primesUpTo(x)) {
    let m = 0;
    for (let q = p; q <= x; q *= p) m++;
    const term = mulInt(lnRational(p, 1, w), m);
    acc = acc ? add(acc, term) : term;
  }
  return changePrec(acc ?? { lo: ZERO, hi: ZERO, prec: w }, prec);
}

export { bitLength };
