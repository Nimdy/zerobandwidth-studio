/**
 * Unconditional certificates and adversarial inputs for H-PRIM-1 (the "unconditional deterministic method or
 * primality certificate where feasible" control, and the synthetic input classes).
 *
 *  - Pocklington certificates for constructed primes (Maurer-style recursive construction). The verifier is the
 *    proof; the construction only has to produce a certificate that verifies.
 *  - Compositeness: a strong-test witness or an explicit factorization is a proof; nothing is assumed.
 *  - Carmichael numbers by Chernick's form (6k+1)(12k+1)(18k+1) with all three factors prime, checked against
 *    Korselt's criterion on the actual factors (so the label never rests on a citation).
 *  - Strong pseudoprimes to base 2: composite Mersenne numbers 2^p − 1 (p prime) and composite Fermat numbers, each
 *    checked by running the base-2 test and by finding a proving witness at another base.
 */
import { FIRST_PRIMES, ONE, SplitMix64, TWO, ZERO, bitLen, decompose, gcd, newCounter, powMod, strongProbablePrime, type OpCounter } from "./modular.ts";
import { rangeProven, smallestFactorTrial } from "./methods.ts";

/** Below this bound a certificate leaf is proved by trial division. */
export const LEAF_LIMIT = BigInt(2) ** BigInt(34);

export interface PocklingtonCertificate {
  n: string;
  /** The prime q dividing n − 1 with q² > n. */
  q: string;
  /** a with a^(n−1) ≡ 1 and gcd(a^((n−1)/q) − 1, n) = 1. */
  a: string;
  /** Certificate of q, or "trial-division" when q < LEAF_LIMIT. */
  qCertificate: PocklingtonCertificate | "trial-division";
}

/**
 * Pocklington's criterion (Pocklington 1914; e.g. Crandall & Pomerance, Prime Numbers, §4.1 — unverified citation
 * for the section; the proof below is self-contained): let q be prime, q | n − 1, q² > n, and a with
 * a^(n−1) ≡ 1 (mod n) and gcd(a^((n−1)/q) − 1, n) = 1. If p is any prime factor of n, the order of a mod p divides
 * n − 1 but not (n − 1)/q, so q divides that order, which divides p − 1; hence p > q > √n. A composite n has a prime
 * factor ≤ √n, so n is prime.
 */
export function verifyPocklington(cert: PocklingtonCertificate, ctr: OpCounter = newCounter()): boolean {
  const n = BigInt(cert.n);
  const q = BigInt(cert.q);
  const a = BigInt(cert.a);
  if (n < BigInt(3) || q < TWO) return false;
  if ((n - ONE) % q !== ZERO) return false;
  if (q * q <= n) return false;
  if (powMod(a, n - ONE, n, ctr) !== ONE) return false;
  const g = gcd(powMod(a, (n - ONE) / q, n, ctr) - ONE, n);
  if (g !== ONE) return false;
  if (cert.qCertificate === "trial-division") {
    if (q >= LEAF_LIMIT) return false;
    return smallestFactorTrial(Number(q)).factor === Number(q);
  }
  if (BigInt(cert.qCertificate.n) !== q) return false;
  return verifyPocklington(cert.qCertificate, ctr);
}

function smallPrimeOfBits(bits: number, rng: SplitMix64): bigint {
  for (;;) {
    const c = rng.oddWithBits(bits);
    if (smallestFactorTrial(Number(c)).factor === Number(c)) return c;
  }
}

const SMALL_SIEVE_PRIMES = [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97].map((p) => BigInt(p));

function hasSmallFactor(n: bigint): boolean {
  for (const p of SMALL_SIEVE_PRIMES) if (n !== p && n % p === ZERO) return true;
  return false;
}

/**
 * A prime with exactly `bits` bits and a Pocklington certificate (bits ≥ 3). Recursive: q has ⌊bits/2⌋ + 2 bits
 * so q² ≥ 2^(2⌊bits/2⌋+2) > 2^bits > n; n = 2kq + 1 with k uniform in the range that gives exactly `bits` bits.
 * Distribution: NOT uniform over primes — every n has a large prime factor of n − 1 (disclosed in reports).
 */
export function certifiedPrime(bits: number, rng: SplitMix64): { p: bigint; certificate: PocklingtonCertificate | "trial-division" } {
  if (!Number.isInteger(bits) || bits < 3 || bits > 4096) throw new RangeError("bits must be 3–4096");
  if (bits <= 34) return { p: smallPrimeOfBits(bits, rng), certificate: "trial-division" };
  const qBits = Math.floor(bits / 2) + 2;
  const { p: q, certificate: qCert } = certifiedPrime(qBits, rng);
  const lo = ONE << BigInt(bits - 1);
  const hi = (ONE << BigInt(bits)) - ONE;
  const twoQ = TWO * q;
  const kMin = (lo - ONE + twoQ - ONE) / twoQ; // ceil((lo − 1)/2q)
  const kMax = (hi - ONE) / twoQ;
  const ctr = newCounter();
  for (let attempt = 0; attempt < 1_000_000; attempt++) {
    const k = rng.range(kMin, kMax);
    const n = twoQ * k + ONE;
    if (bitLen(n) !== bits || hasSmallFactor(n)) continue;
    const dec = decompose(n);
    if (!strongProbablePrime(dec, TWO, ctr)) continue;
    for (let a = 2; a < 200; a++) {
      const A = BigInt(a);
      if (powMod(A, n - ONE, n, ctr) !== ONE) break; // n composite
      if (gcd(powMod(A, (n - ONE) / q, n, ctr) - ONE, n) === ONE) {
        const certificate: PocklingtonCertificate = {
          n: n.toString(),
          q: q.toString(),
          a: String(a),
          qCertificate: qCert === "trial-division" ? "trial-division" : qCert,
        };
        if (!verifyPocklington(certificate)) throw new Error("constructed certificate failed its own verification");
        return { p: n, certificate };
      }
    }
  }
  throw new Error("certifiedPrime: no prime found within the attempt guard");
}

/** Search bases 2.. for a strong witness (a proof that n is composite). Returns null if none in [2, maxBase]. */
export function findStrongWitness(n: bigint, maxBase = 200, ctr: OpCounter = newCounter()): number | null {
  if (n % TWO === ZERO) return n === TWO ? null : 2;
  const dec = decompose(n);
  for (let a = 2; a <= maxBase; a++) {
    if (BigInt(a) % n === ZERO) continue;
    if (!strongProbablePrime(dec, BigInt(a), ctr)) return a;
  }
  return null;
}

export function isStrongPseudoprimeBase(n: bigint, base: number): boolean {
  return strongProbablePrime(decompose(n), BigInt(base), newCounter());
}

/**
 * Korselt's criterion (Korselt 1899): n is a Carmichael number iff n is composite, squarefree, and p − 1 | n − 1
 * for every prime p | n. Checked on a given factorization whose factors must each be proven prime by the caller.
 */
export function korselt(n: bigint, primeFactors: readonly bigint[]): boolean {
  if (primeFactors.length < 2) return false;
  let prod = ONE;
  const seen = new Set<string>();
  for (const p of primeFactors) {
    if (seen.has(p.toString())) return false;
    seen.add(p.toString());
    prod *= p;
    if ((n - ONE) % (p - ONE) !== ZERO) return false;
  }
  return prod === n;
}

function chernick(k: bigint): [bigint, bigint, bigint] {
  return [BigInt(6) * k + ONE, BigInt(12) * k + ONE, BigInt(18) * k + ONE];
}

/** Factor primality for constructed composites: trial division below 2^44, else the range-proven set (factors here
 *  stay far below ψ13); returns the assurance actually used. */
export function proveSmallPrime(p: bigint): { prime: boolean; basis: "trial-division" | "range-proven" } {
  if (p < BigInt(2) ** BigInt(44)) return { prime: smallestFactorTrial(Number(p)).factor === Number(p), basis: "trial-division" };
  const r = rangeProven(p);
  if (r.verdict === "refused") throw new RangeError("factor above the proven range");
  return { prime: r.verdict === "prime", basis: "range-proven" };
}

/**
 * A Chernick Carmichael number (6k+1)(12k+1)(18k+1) with exactly `bits` bits, or null when the band admits none
 * within the attempt budget. All three factors prime ⇒ Carmichael by Korselt (each p − 1 divides 36k(36k²+11k+1)).
 */
export function chernickCarmichael(bits: number, rng: SplitMix64, attempts = 200_000): { n: bigint; factors: bigint[]; factorBasis: string } | null {
  const lo = ONE << BigInt(bits - 1);
  const hi = ONE << BigInt(bits);
  const value = (k: bigint) => { const [a, b, c] = chernick(k); return a * b * c; };
  // k range by bisection on the increasing map k ↦ value(k).
  const firstAtLeast = (target: bigint): bigint => {
    let a = ONE;
    let b = ONE;
    while (value(b) < target) b *= TWO;
    while (a < b) { const m = (a + b) / TWO; if (value(m) < target) a = m + ONE; else b = m; }
    return a;
  };
  const kMin = firstAtLeast(lo);
  const kMax = firstAtLeast(hi) - ONE;
  if (kMax < kMin) return null;
  const span = kMax - kMin + ONE;
  const ctr = newCounter();
  const tryK = (k: bigint) => {
    const fs = chernick(k);
    for (const f of fs) { if (hasSmallFactor(f) || !strongProbablePrime(decompose(f), TWO, ctr)) return null; }
    const proofs = fs.map(proveSmallPrime);
    if (!proofs.every((p) => p.prime)) return null;
    const n = fs[0] * fs[1] * fs[2];
    if (!korselt(n, fs)) throw new Error("Chernick product failed Korselt; construction bug");
    return { n, factors: fs, factorBasis: proofs.map((p) => p.basis).join(",") };
  };
  if (span <= BigInt(attempts)) {
    // Small band: scan every k from a random offset so the pick is not always the smallest.
    const start = rng.range(ZERO, span - ONE);
    for (let i = ZERO; i < span; i += ONE) {
      const r = tryK(kMin + ((start + i) % span));
      if (r) return r;
    }
    return null;
  }
  for (let i = 0; i < attempts; i++) {
    const r = tryK(rng.range(kMin, kMax));
    if (r) return r;
  }
  return null;
}

export interface SpecialSpsp {
  n: bigint;
  label: string;
}

/**
 * Composite Mersenne 2^p − 1 (p prime, p ≤ maxBits) and Fermat 2^(2^m) + 1 numbers. Both families are strong
 * probable primes to base 2 when composite (for 2^p − 1: n − 1 = 2·(2^(p−1) − 1), and 2^(2^(p−1)−1) ≡ 1 because
 * p | 2^(p−1) − 1; for F_m: 2^(2^m) ≡ −1). Membership is re-checked here by running the base-2 test, and
 * compositeness by finding a witness at another base, so no list of Mersenne or Fermat primes is assumed.
 */
export function specialStrongPseudoprimes(maxBits: number): SpecialSpsp[] {
  const out: SpecialSpsp[] = [];
  const primesP = FIRST_PRIMES.concat([53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131, 137, 139, 149, 151, 157, 163, 167, 173, 179, 181, 191, 193, 197, 199]);
  for (const p of primesP) {
    if (p > maxBits) break;
    const n = (ONE << BigInt(p)) - ONE;
    if (n < BigInt(9)) continue;
    if (!isStrongPseudoprimeBase(n, 2)) continue;
    if (findStrongWitness(n, 64) === null) continue; // probably prime: not a pseudoprime
    out.push({ n, label: `M${p}` });
  }
  for (let m = 1; m <= 12; m++) {
    const bits = (1 << m) + 1;
    if (bits > maxBits) break;
    const n = (ONE << BigInt(1 << m)) + ONE;
    if (!isStrongPseudoprimeBase(n, 2)) continue;
    if (findStrongWitness(n, 64) === null) continue;
    out.push({ n, label: `F${m}` });
  }
  return out;
}
