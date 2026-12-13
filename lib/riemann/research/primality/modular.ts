/**
 * Exact modular arithmetic for the primality lane (P08, H-PRIM-1). BigInt, with an exact Number fast path for
 * n < 2^26 (every product of two residues is then < 2^52 and exactly representable). Every modular multiplication
 * (squarings included) is counted in the caller's OpCounter, so cost is reported in modmuls, not guessed.
 */

export const ZERO = BigInt(0);
export const ONE = BigInt(1);
export const TWO = BigInt(2);

/** Below this modulus the Number path is exact. */
export const NUMBER_PATH_LIMIT = 1 << 26;
const NUMBER_PATH_LIMIT_BIG = BigInt(NUMBER_PATH_LIMIT);

export interface OpCounter {
  modmul: number;
}

export function newCounter(): OpCounter {
  return { modmul: 0 };
}

export function toBig(n: bigint | number | string): bigint {
  if (typeof n === "bigint") return n;
  if (typeof n === "number") {
    if (!Number.isSafeInteger(n)) throw new RangeError("integer must be safe or given as bigint/string");
    return BigInt(n);
  }
  if (!/^\d+$/.test(n)) throw new RangeError("integer string must be decimal digits");
  return BigInt(n);
}

export function gcd(a: bigint, b: bigint): bigint {
  if (a < ZERO) a = -a;
  if (b < ZERO) b = -b;
  while (b !== ZERO) { const t = a % b; a = b; b = t; }
  return a;
}

export function bitLen(n: bigint): number {
  return n <= ZERO ? 0 : n.toString(2).length;
}

/** base^exp mod n by left-to-right binary exponentiation (BigInt). n ≥ 2, exp ≥ 0. */
export function powMod(base: bigint, exp: bigint, n: bigint, ctr: OpCounter): bigint {
  if (n === ONE) return ZERO;
  let b = base % n;
  if (b < ZERO) b += n;
  if (exp === ZERO) return ONE;
  const bits = exp.toString(2);
  let r = b;
  for (let i = 1; i < bits.length; i++) {
    r = (r * r) % n;
    ctr.modmul++;
    if (bits.charCodeAt(i) === 49) { r = (r * b) % n; ctr.modmul++; }
  }
  return r;
}

/** Number-path powMod for n < 2^26 (exact). */
export function powModNumber(base: number, exp: number, n: number, ctr: OpCounter): number {
  if (n === 1) return 0;
  let b = base % n;
  if (exp === 0) return 1;
  let r = 1;
  let first = true;
  // right-to-left keeps the loop simple; count every multiplication that is performed
  let e = exp;
  while (e > 0) {
    if (e & 1) {
      if (first) { r = b; first = false; } else { r = (r * b) % n; ctr.modmul++; }
    }
    e = Math.floor(e / 2);
    if (e > 0) { b = (b * b) % n; ctr.modmul++; }
  }
  return r;
}

/** n − 1 = d·2^s with d odd (n odd ≥ 3). */
export interface Decomposition {
  n: bigint;
  d: bigint;
  s: number;
}

export function decompose(n: bigint): Decomposition {
  if (n < BigInt(3) || n % TWO === ZERO) throw new RangeError("decompose needs an odd n ≥ 3");
  let d = n - ONE;
  let s = 0;
  while (d % TWO === ZERO) { d /= TWO; s++; }
  return { n, d, s };
}

/**
 * Strong probable-prime test of odd n ≥ 3 to base a (Miller 1976; the "strong" form of Selfridge): with
 * n − 1 = d·2^s, n passes iff a^d ≡ 1 or a^(d·2^r) ≡ −1 (mod n) for some 0 ≤ r < s. A prime passes for every a
 * with n ∤ a; a failure is an unconditional proof that n is composite. Precondition: a mod n ≠ 0 (callers skip
 * such bases; they carry no information).
 */
export function strongProbablePrime(dec: Decomposition, a: bigint, ctr: OpCounter): boolean {
  const { n, d, s } = dec;
  if (n < NUMBER_PATH_LIMIT_BIG) {
    const nn = Number(n);
    const nm1 = nn - 1;
    let x = powModNumber(Number(a % n), Number(d), nn, ctr);
    if (x === 1 || x === nm1) return true;
    for (let r = 1; r < s; r++) {
      x = (x * x) % nn;
      ctr.modmul++;
      if (x === nm1) return true;
      if (x === 1) return false;
    }
    return false;
  }
  const nm1 = n - ONE;
  let x = powMod(a, d, n, ctr);
  if (x === ONE || x === nm1) return true;
  for (let r = 1; r < s; r++) {
    x = (x * x) % n;
    ctr.modmul++;
    if (x === nm1) return true;
    if (x === ONE) return false;
  }
  return false;
}

/** The first prime numbers, as used by the range-proven base sets. */
export const FIRST_PRIMES: readonly number[] = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47];

/** Seeded deterministic PRNG (splitmix64 over BigInt) — reproducible trial generation, never security. */
export class SplitMix64 {
  private state: bigint;
  private static readonly MASK = (BigInt(1) << BigInt(64)) - BigInt(1);
  constructor(seed: string) {
    // FNV-1a 64-bit over the seed's UTF-16 code units.
    let h = BigInt("0xcbf29ce484222325");
    const prime = BigInt("0x100000001b3");
    for (let i = 0; i < seed.length; i++) {
      h ^= BigInt(seed.charCodeAt(i));
      h = (h * prime) & SplitMix64.MASK;
    }
    this.state = h;
  }
  next64(): bigint {
    const M = SplitMix64.MASK;
    this.state = (this.state + BigInt("0x9e3779b97f4a7c15")) & M;
    let z = this.state;
    z = ((z ^ (z >> BigInt(30))) * BigInt("0xbf58476d1ce4e5b9")) & M;
    z = ((z ^ (z >> BigInt(27))) * BigInt("0x94d049bb133111eb")) & M;
    return z ^ (z >> BigInt(31));
  }
  /** Uniform integer with exactly `bits` random bits (0 ≤ v < 2^bits). */
  bits(bits: number): bigint {
    let v = ZERO;
    let have = 0;
    while (have < bits) { v = (v << BigInt(64)) | this.next64(); have += 64; }
    return v >> BigInt(have - bits);
  }
  /** Uniform integer in [lo, hi] by rejection sampling (unbiased). */
  range(lo: bigint, hi: bigint): bigint {
    if (hi < lo) throw new RangeError("empty range");
    const span = hi - lo + ONE;
    const b = bitLen(span);
    for (;;) {
      const v = this.bits(b);
      if (v < span) return lo + v;
    }
  }
  /** Uniform odd integer with exactly `bits` bits (top bit set), bits ≥ 2. */
  oddWithBits(bits: number): bigint {
    const top = ONE << BigInt(bits - 1);
    return (top | this.bits(bits - 1)) | ONE;
  }
  /** Uniform float in [0, 1) for sampling decisions (53 bits). */
  unit(): number {
    return Number(this.next64() >> BigInt(11)) / 9007199254740992;
  }
}
