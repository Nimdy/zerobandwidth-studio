/**
 * The four primality methods of H-PRIM-1, each at its OWN assurance level (never mixed):
 *
 *  millerBach      bases 2..⌊2·ln²n⌋ (Bach's explicit witness bound under GRH for Dirichlet L-functions).
 *                  assurance "conditional-on-GRH-unless-proof": a "prime" verdict is a proof only if that GRH is
 *                  a theorem AND Bach's published implication holds as transcribed (card CARD-MILLER-BACH).
 *  rangeProven     the first k prime bases, below the published ψ_k bounds; refuses outside them.
 *  probabilistic   k uniformly random bases; a composite passes with probability ≤ 4^-k.
 *  exactReference  sieve table or trial division below a limit; refuses above it.
 *
 * Every "composite" verdict from a strong test is unconditional: a failing base is a proof of compositeness. The
 * assurance label describes what a "prime" verdict rests on.
 */
import { approx, floorShift, lnRational, mulInt, square } from "../arith/interval.ts";
import {
  FIRST_PRIMES,
  ONE,
  SplitMix64,
  TWO,
  ZERO,
  decompose,
  newCounter,
  strongProbablePrime,
  toBig,
  type OpCounter,
} from "./modular.ts";

export type PrimalityVerdict = "prime" | "composite" | "refused";
export type Assurance = "proven-range" | "conditional-on-GRH-unless-proof" | "probabilistic" | "exact-reference";
export type MethodId = "miller-bach" | "range-proven" | "probabilistic" | "exact-reference";

export interface PrimalityResult {
  method: MethodId;
  verdict: PrimalityVerdict;
  assurance: Assurance;
  basesTried: number;
  modmulCount: number;
  /** Wall time of this call (process.hrtime), ns. */
  timeNs: number;
  /** The strong-test base that proved compositeness, or the factor found by the exact reference. */
  witness: string | null;
  refusalReason: string | null;
  detail: Record<string, unknown>;
}

const nowNs = () => process.hrtime.bigint();

function finish(method: MethodId, assurance: Assurance, t0: bigint, ctr: OpCounter, partial: Partial<PrimalityResult> & { verdict: PrimalityVerdict }): PrimalityResult {
  return {
    method,
    assurance,
    basesTried: 0,
    witness: null,
    refusalReason: null,
    detail: {},
    ...partial,
    modmulCount: ctr.modmul,
    timeNs: Number(nowNs() - t0),
  };
}

/** Shared handling of n ≤ 3 and even n; returns null for odd n ≥ 5. */
function trivial(n: bigint): { verdict: "prime" | "composite"; witness: string | null } | null {
  if (n < TWO) throw new RangeError("primality is defined here for integers n ≥ 2");
  if (n === TWO || n === BigInt(3)) return { verdict: "prime", witness: null };
  if (n % TWO === ZERO) return { verdict: "composite", witness: "2" };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Miller–Bach
// ---------------------------------------------------------------------------------------------------------------

export interface BaseBound {
  /** ⌊2·ln²n⌋, certified: computed from an outward enclosure of 2·ln²n whose floor is unambiguous. */
  bound: number;
  /** Precision (bits) at which the floor became unambiguous. */
  prec: number;
  /** DISPLAY ONLY approximations of the enclosure endpoints. */
  enclosure: { lo: string; hi: string };
}

/**
 * ⌊2·(ln n)²⌋ with no base skipped: enclose 2·ln²n at increasing precision until ⌊lo⌋ = ⌊hi⌋. The value is never an
 * integer for n ≥ 2 (ln n is transcendental by Lindemann–Weierstrass, hence so is 2·ln²n), so the loop terminates.
 * The bases a < 2·ln²n are exactly 2..⌊2·ln²n⌋.
 */
export function millerBachBaseBound(nIn: bigint | number | string): BaseBound {
  const n = toBig(nIn);
  if (n < TWO) throw new RangeError("n ≥ 2");
  for (let prec = 32; prec <= 4096; prec *= 2) {
    const v = mulInt(square(lnRational(n, ONE, prec)), 2);
    const lo = floorShift(v.lo, prec);
    const hi = floorShift(v.hi, prec);
    if (lo === hi) {
      if (lo > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("base bound exceeds the safe-integer range");
      return { bound: Number(lo), prec, enclosure: { lo: String(approx({ lo: v.lo, hi: v.lo, prec })), hi: String(approx({ lo: v.hi, hi: v.hi, prec })) } };
    }
  }
  throw new Error("2·ln²n floor not resolved within 4096 bits");
}

/**
 * Miller's test with Bach's witness bound: n odd composite ⇒ (under GRH for Dirichlet L-functions mod n, per
 * Bach 1990 — see CARD-MILLER-BACH for the exact, partly unverified, citation) some base a < 2·ln²n is a strong
 * witness. Bases above n − 1 are not needed: if every a in 2..n−1 passes, n is prime unconditionally (an odd
 * composite n has a strong witness below n), and `detail.exhaustive` says so.
 */
export function millerBach(nIn: bigint | number | string): PrimalityResult {
  const t0 = nowNs();
  const ctr = newCounter();
  const n = toBig(nIn);
  const triv = trivial(n);
  if (triv) return finish("miller-bach", "conditional-on-GRH-unless-proof", t0, ctr, { verdict: triv.verdict, witness: triv.witness, detail: { trivial: true } });
  const { bound } = millerBachBaseBound(n);
  const nMinus1 = n - ONE > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(n - ONE);
  const lastBase = Math.min(bound, nMinus1);
  const dec = decompose(n);
  let tried = 0;
  for (let a = 2; a <= lastBase; a++) {
    tried++;
    if (!strongProbablePrime(dec, BigInt(a), ctr)) {
      return finish("miller-bach", "conditional-on-GRH-unless-proof", t0, ctr, { verdict: "composite", basesTried: tried, witness: String(a), detail: { baseBound: bound, lastBase } });
    }
  }
  return finish("miller-bach", "conditional-on-GRH-unless-proof", t0, ctr, {
    verdict: "prime",
    basesTried: tried,
    detail: { baseBound: bound, lastBase, exhaustive: lastBase === nMinus1 },
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Range-proven deterministic base sets
// ---------------------------------------------------------------------------------------------------------------

export interface RangeProvenTier {
  /** ψ_k: the smallest odd composite that is a strong pseudoprime to every one of the first k prime bases. */
  k: number;
  psi: string;
  citation: string;
}

/**
 * ψ_k values (OEIS A014233), so the first k prime bases are a proof of primality for every n < ψ_k.
 * Transcribed, not re-derived; tests re-check that each value is composite, passes its own base set and (where
 * ψ_{k+1} > ψ_k) fails base p_{k+1}, and re-derive ψ_1 exhaustively. Minimality of the large values rests on the
 * cited computations.
 */
export const RANGE_PROVEN_TIERS: readonly RangeProvenTier[] = [
  { k: 1, psi: "2047", citation: "Pomerance, Selfridge & Wagstaff, 'The pseudoprimes to 25·10^9', Math. Comp. 35 (1980) 1003–1026 (unverified citation; value re-derived exhaustively in tests)" },
  { k: 2, psi: "1373653", citation: "Pomerance, Selfridge & Wagstaff 1980, ibid. (unverified citation)" },
  { k: 3, psi: "25326001", citation: "Pomerance, Selfridge & Wagstaff 1980, ibid. (unverified citation)" },
  { k: 4, psi: "3215031751", citation: "Pomerance, Selfridge & Wagstaff 1980, ibid. (unverified citation)" },
  { k: 5, psi: "2152302898747", citation: "Jaeschke, 'On strong pseudoprimes to several bases', Math. Comp. 61 (1993) 915–926 (unverified citation)" },
  { k: 6, psi: "3474749660383", citation: "Jaeschke 1993, ibid. (unverified citation)" },
  { k: 7, psi: "341550071728321", citation: "Jaeschke 1993, ibid. (unverified citation)" },
  { k: 8, psi: "341550071728321", citation: "Jaeschke 1993, ibid. (unverified citation)" },
  { k: 9, psi: "3825123056546413051", citation: "Jiang & Deng, 'Strong pseudoprimes to the first eight prime bases', Math. Comp. 83 (2014) 2915–2924 (unverified citation)" },
  { k: 10, psi: "3825123056546413051", citation: "Jiang & Deng 2014, ibid. (unverified citation)" },
  { k: 11, psi: "3825123056546413051", citation: "Jiang & Deng 2014, ibid. (unverified citation)" },
  {
    k: 12,
    psi: "318665857834031151167461",
    citation:
      "Sorenson & Webster, 'Strong pseudoprimes to twelve prime bases', Math. Comp. 86 (2017) 985–1003, arXiv:1509.00864 (2015); the value was exhibited as an upper bound by Jiang & Deng 2014 (unverified citation — attribution as the brief states it, 'Jiang & Deng 2014', is not confirmed here)",
  },
  { k: 13, psi: "3317044064679887385961981", citation: "Sorenson & Webster 2017 (arXiv 2015), ibid. (unverified citation)" },
];

/** The largest n (exclusive) any tier covers. */
export const RANGE_PROVEN_LIMIT = BigInt(RANGE_PROVEN_TIERS[RANGE_PROVEN_TIERS.length - 1].psi);

export function rangeProvenTier(n: bigint): RangeProvenTier | null {
  for (const t of RANGE_PROVEN_TIERS) if (n < BigInt(t.psi)) return t;
  return null;
}

export function rangeProven(nIn: bigint | number | string): PrimalityResult {
  const t0 = nowNs();
  const ctr = newCounter();
  const n = toBig(nIn);
  const triv = trivial(n);
  if (triv) return finish("range-proven", "proven-range", t0, ctr, { verdict: triv.verdict, witness: triv.witness, detail: { trivial: true } });
  const tier = rangeProvenTier(n);
  if (!tier) {
    return finish("range-proven", "proven-range", t0, ctr, {
      verdict: "refused",
      refusalReason: "outside_proven_range",
      detail: { limit: RANGE_PROVEN_LIMIT.toString() },
    });
  }
  const dec = decompose(n);
  let tried = 0;
  for (const p of FIRST_PRIMES.slice(0, tier.k)) {
    const a = BigInt(p);
    if (a % n === ZERO) continue; // n is this prime base itself: no information
    tried++;
    if (!strongProbablePrime(dec, a, ctr)) {
      return finish("range-proven", "proven-range", t0, ctr, { verdict: "composite", basesTried: tried, witness: String(p), detail: { k: tier.k, psiK: tier.psi } });
    }
  }
  return finish("range-proven", "proven-range", t0, ctr, { verdict: "prime", basesTried: tried, detail: { k: tier.k, psiK: tier.psi } });
}

// ---------------------------------------------------------------------------------------------------------------
// Probabilistic Miller–Rabin
// ---------------------------------------------------------------------------------------------------------------

/**
 * k bases drawn uniformly from [2, n − 2] with a seeded PRNG. For odd composite n the strong liars number at most
 * φ(n)/4 (Rabin 1980, J. Number Theory 12, 128–138; Monier 1980, Theoret. Comput. Sci. 12, 97–108 — unverified
 * citation for the exact theorem numbers; the bound is stated for n > 9, and for n = 9 the only liars ±1 lie
 * outside [2, n − 2]), so P(a composite n passes k independent rounds) ≤ 4^-k. That bounds the error FOR A FIXED n
 * over the base choice; it is not the probability that a passing n is composite.
 */
export function probabilistic(nIn: bigint | number | string, rounds: number, seed: string): PrimalityResult {
  const t0 = nowNs();
  const ctr = newCounter();
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 256) throw new RangeError("rounds must be 1–256");
  const n = toBig(nIn);
  const errorBound = `4^-${rounds}`;
  const triv = trivial(n);
  if (triv) return finish("probabilistic", "probabilistic", t0, ctr, { verdict: triv.verdict, witness: triv.witness, detail: { trivial: true, rounds, errorBound } });
  const rng = new SplitMix64(`${seed}|${n.toString()}`);
  const dec = decompose(n);
  for (let i = 0; i < rounds; i++) {
    const a = rng.range(TWO, n - TWO);
    if (!strongProbablePrime(dec, a, ctr)) {
      return finish("probabilistic", "probabilistic", t0, ctr, { verdict: "composite", basesTried: i + 1, witness: a.toString(), detail: { rounds, errorBound } });
    }
  }
  return finish("probabilistic", "probabilistic", t0, ctr, { verdict: "prime", basesTried: rounds, detail: { rounds, errorBound, errorBoundLog2: -2 * rounds } });
}

// ---------------------------------------------------------------------------------------------------------------
// Exact reference
// ---------------------------------------------------------------------------------------------------------------

export interface ExactOptions {
  /** A primality table (1 = prime) covering n < table.length, e.g. from psi.ts simpleSieve. */
  table?: Uint8Array;
  /** Trial division is used for n < 2^trialLimitBits (default 44, at most 52). */
  trialLimitBits?: number;
}

/** Trial division of an odd n < 2^52 by 3, 5, then 6j ± 1 up to ⌊√n⌋ (Number arithmetic is exact there). */
export function smallestFactorTrial(n: number): { factor: number; divisions: number } {
  if (!Number.isSafeInteger(n) || n < 2 || n >= 2 ** 52) throw new RangeError("trial division domain is 2 ≤ n < 2^52");
  if (n % 2 === 0) return { factor: 2, divisions: 1 };
  if (n % 3 === 0) return { factor: 3, divisions: 2 };
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  let divisions = 2;
  for (let f = 5; f <= r; f += 6) {
    divisions += 2;
    if (n % f === 0) return { factor: f, divisions };
    if (n % (f + 2) === 0) return { factor: f + 2, divisions };
  }
  return { factor: n, divisions };
}

export function exactReference(nIn: bigint | number | string, options: ExactOptions = {}): PrimalityResult {
  const t0 = nowNs();
  const ctr = newCounter();
  const n = toBig(nIn);
  if (n < TWO) throw new RangeError("n ≥ 2");
  const bits = Math.min(options.trialLimitBits ?? 44, 52);
  if (options.table && n < BigInt(options.table.length)) {
    const prime = options.table[Number(n)] === 1;
    return finish("exact-reference", "exact-reference", t0, ctr, { verdict: prime ? "prime" : "composite", detail: { route: "sieve-table" } });
  }
  if (n >= BigInt(2) ** BigInt(bits)) {
    return finish("exact-reference", "exact-reference", t0, ctr, { verdict: "refused", refusalReason: "above_exact_limit", detail: { limitBits: bits } });
  }
  const { factor, divisions } = smallestFactorTrial(Number(n));
  const prime = factor === Number(n);
  return finish("exact-reference", "exact-reference", t0, ctr, {
    verdict: prime ? "prime" : "composite",
    witness: prime ? null : String(factor),
    detail: { route: "trial-division", divisions },
  });
}

export const METHOD_IDS: readonly MethodId[] = ["miller-bach", "range-proven", "probabilistic", "exact-reference"];
