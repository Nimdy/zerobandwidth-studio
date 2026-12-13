/**
 * H-CRYPTO-2 / H-ZK-3′: negative fundamental discriminants and the frozen panel orders (preregistration §1, protocol
 * choices PC-1…PC-4 in ./protocol.ts). Everything here is integer arithmetic on D = |d| < 2^53; nothing calls PARI.
 *
 *  - d = −D is fundamental iff D ≡ 3 (mod 4) and D squarefree, or D = 4m with m ≡ 1, 2 (mod 4) and m squarefree.
 *  - The Kronecker symbol (d/p) for p < 100: p = 2 is inert iff d ≡ 5 (mod 8), i.e. D ≡ 3 (mod 8); an odd p is inert
 *    iff −D is a quadratic non-residue mod p.
 *  - WORST CASE of a bin: the fundamental D with the most inert primes p < 100 (25 primes), ties to the smaller D. When
 *    some D in the bin has all 25 inert, the order is the increasing list of such D (found by a CRT sieve on
 *    8·3·5·…·23); otherwise the bin is scanned exhaustively and ranked by (count desc, D asc).
 *  - SEEDED picks: u drawn uniformly in the bin from the named stream; the pick is the smallest fundamental D ≥ u not
 *    already taken (wrapping to the bin's start); the replacement order continues upward from the pick.
 */
import { Stream } from "../zetakem/rng.ts";
import { BO, BZ } from "./group.ts";

export const PRIMES_BELOW_100: readonly number[] = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97];

let smallPrimes: Uint32Array | null = null;
/** Primes up to 3.2·10^6 (enough to test squarefreeness of D < 10^13). */
export function primesUpTo(limit: number): Uint32Array {
  const sieve = new Uint8Array(limit + 1);
  const out: number[] = [];
  for (let i = 2; i <= limit; i++) {
    if (sieve[i]) continue;
    out.push(i);
    for (let j = i * i; j <= limit; j += i) sieve[j] = 1;
  }
  return Uint32Array.from(out);
}
function trialPrimes(): Uint32Array {
  if (!smallPrimes) smallPrimes = primesUpTo(3_200_000);
  return smallPrimes;
}

export function isSquarefree(n: number): boolean {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`isSquarefree: ${n}`);
  if (n > 3_200_000 * 3_200_000) throw new RangeError("isSquarefree: beyond the trial-division table");
  const P = trialPrimes();
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    const q = p * p;
    if (q > n) return true;
    if (n % q === 0) return false;
  }
  return true;
}

/** Is d = −D a fundamental discriminant? */
export function isFundamentalNeg(D: number): boolean {
  if (!Number.isSafeInteger(D) || D < 3) return false;
  const r = D % 4;
  if (r === 3) return isSquarefree(D);
  if (r === 0) {
    const m = D / 4;
    const s = m % 4;
    return (s === 1 || s === 2) && isSquarefree(m);
  }
  return false;
}

/** (−D / p) for a prime p (Kronecker symbol; p = 2 by the mod-8 rule). */
export function kroneckerNeg(D: number, p: number): -1 | 0 | 1 {
  if (p === 2) {
    if (D % 2 === 0) return 0;
    const d8 = (8 - (D % 8)) % 8;
    return d8 === 1 || d8 === 7 ? 1 : -1;
  }
  const a = ((-D % p) + p) % p;
  if (a === 0) return 0;
  // Euler's criterion (p < 2^26 here, so the products stay exact).
  let result = 1;
  let base = a;
  let e = (p - 1) / 2;
  while (e > 0) {
    if (e & 1) result = Number((BigInt(result) * BigInt(base)) % BigInt(p));
    base = Number((BigInt(base) * BigInt(base)) % BigInt(p));
    e >>= 1;
  }
  return result === 1 ? 1 : -1;
}

/** Quadratic-character tables: NONRES[p][a] = 1 iff a is a non-residue mod p (odd p < 100). */
const NONRES: Map<number, Uint8Array> = new Map();
for (const p of PRIMES_BELOW_100) {
  if (p === 2) continue;
  const t = new Uint8Array(p).fill(1);
  t[0] = 0;
  for (let x = 1; x < p; x++) t[(x * x) % p] = 0;
  NONRES.set(p, t);
}

export function inertCount(D: number): number {
  let c = D % 8 === 3 ? 1 : 0;
  for (const p of PRIMES_BELOW_100) {
    if (p === 2) continue;
    const a = ((-D % p) + p) % p;
    if (NONRES.get(p)![a]) c++;
  }
  return c;
}

/** The half-decade bins of protocol choice PC-1: [⌈10^{j/2}⌉, ⌈10^{(j+1)/2}⌉), j = 6 … 25. */
export function binBounds(j: number): { lo: number; hi: number } {
  const ceilPow = (e: number): number => {
    if (e % 2 === 0) return 10 ** (e / 2);
    const N = BigInt("1" + "0".repeat(e));
    let x = BigInt(Math.floor(Math.sqrt(Number(N))));
    while (x * x < N) x++;
    while ((x - BO) * (x - BO) >= N) x--;
    return Number(x);
  };
  return { lo: ceilPow(j), hi: ceilPow(j + 1) };
}

// ---------------------------------------------------------------------------------------------------------------
// The all-25-inert CRT sieve.
const SIEVE_PRIMES = [3, 5, 7, 11, 13, 17, 19, 23];
const SIEVE_MOD = 8 * SIEVE_PRIMES.reduce((a, b) => a * b, 1); // 892 371 480
let sieveResidues: Float64Array | null = null;
function allInertResidues(): Float64Array {
  if (sieveResidues) return sieveResidues;
  let mods = 8;
  let res = [3]; // D ≡ 3 (mod 8): 2 inert
  for (const p of SIEVE_PRIMES) {
    const allowed: number[] = [];
    for (let a = 0; a < p; a++) if (NONRES.get(p)![((p - a) % p)]) allowed.push(a); // −a non-residue
    const inv = Number(modInverse(BigInt(mods % p), BigInt(p)));
    const next: number[] = [];
    for (const x of res) for (const b of allowed) {
      const t = (((b - (x % p)) % p + p) % p) * inv % p;
      next.push(x + mods * t);
    }
    mods *= p;
    res = next;
  }
  res.sort((a, b) => a - b);
  sieveResidues = Float64Array.from(res);
  return sieveResidues;
}
function modInverse(a: bigint, m: bigint): bigint {
  let [r0, r1, s0, s1] = [a, m, BO, BZ];
  while (r1 !== BZ) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  return ((s0 % m) + m) % m;
}

/** Fundamental D in [from, hi) with all 25 primes below 100 inert, in increasing order. */
export function* allInertFundamentals(from: number, hi: number): Generator<number> {
  const R = allInertResidues();
  let base = Math.floor(from / SIEVE_MOD) * SIEVE_MOD;
  for (; base < hi; base += SIEVE_MOD) {
    for (let i = 0; i < R.length; i++) {
      const D = base + R[i];
      if (D < from) continue;
      if (D >= hi) return;
      if (inertCount(D) === 25 && isFundamentalNeg(D)) yield D;
    }
  }
}

/** The worst-case order of a bin: the first `count` entries (fewer if the bin has fewer fundamental D). */
export const EXHAUSTIVE_SCAN_MAX = 1_000_000_000;

export function worstCaseOrder(lo: number, hi: number, count: number): { order: { D: number; inert: number }[]; method: "all-25-sieve" | "all-25-sieve-prefix" | "exhaustive" } {
  const all25: { D: number; inert: number }[] = [];
  for (const D of allInertFundamentals(lo, hi)) {
    all25.push({ D, inert: 25 });
    if (all25.length >= count) break;
  }
  if (all25.length >= count) return { order: all25, method: "all-25-sieve" };
  // Fewer than `count` all-inert D: they are still the exact head of the order (25 is the maximum). A bin too large
  // to scan keeps that head as its whole candidate order (PC-3); a smaller bin is ranked exhaustively.
  if (hi - lo > EXHAUSTIVE_SCAN_MAX) {
    if (!all25.length) throw new Error(`worst case: bin [${lo}, ${hi}) has no all-inert D and is too large to scan`);
    return { order: all25, method: "all-25-sieve-prefix" };
  }
  // Exhaustive: keep a top list by (count desc, D asc) among fundamental D.
  const top: { D: number; inert: number }[] = [];
  const res = new Int32Array(PRIMES_BELOW_100.length);
  PRIMES_BELOW_100.forEach((p, i) => { res[i] = p === 2 ? lo % 8 : (((-lo) % p) + p) % p; });
  const tables = PRIMES_BELOW_100.map((p) => (p === 2 ? null : NONRES.get(p)!));
  for (let D = lo; D < hi; D++) {
    let c = res[0] === 3 ? 1 : 0;
    for (let i = 1; i < 25; i++) c += tables[i]![res[i]];
    // advance residues: −D decreases by 1 for each D step.
    res[0] = (res[0] + 1) & 7;
    for (let i = 1; i < 25; i++) { const p = PRIMES_BELOW_100[i]; res[i] = res[i] === 0 ? p - 1 : res[i] - 1; }
    if (top.length >= count && c < top[top.length - 1].inert) continue;
    if (top.length >= count && c === top[top.length - 1].inert) continue; // ties go to the smaller D, already held
    if (!isFundamentalNeg(D)) continue;
    let k = top.length;
    while (k > 0 && top[k - 1].inert < c) k--;
    top.splice(k, 0, { D, inert: c });
    if (top.length > count) top.pop();
  }
  return { order: top, method: "exhaustive" };
}

/** Smallest fundamental D ≥ start in [lo, hi) (wrapping once) not in `taken`; null if none. */
export function nextFundamental(start: number, lo: number, hi: number, taken: ReadonlySet<number>): number | null {
  for (let D = start; D < hi; D++) if (!taken.has(D) && isFundamentalNeg(D)) return D;
  for (let D = lo; D < start; D++) if (!taken.has(D) && isFundamentalNeg(D)) return D;
  return null;
}

export interface SlotOrder {
  slot: string;
  bin: number;
  role: "worst" | "seeded";
  position: number;
  /** The frozen candidate order: candidates[0] is the pick, the rest are replacements in order. */
  candidates: { D: number; inert: number }[];
  draw?: number;
}

/**
 * The three slots of one bin in their frozen order: the worst case, then `seeded` picks from stream `label`.
 * Candidate lists are disjoint within the bin (each later slot skips every earlier slot's candidates).
 */
export function binSlots(prefix: string, j: number, label: string, seeded: number, depth: number, exclude: ReadonlySet<number> = new Set(), withWorst = true): SlotOrder[] {
  const { lo, hi } = binBounds(j);
  const taken = new Set<number>(exclude);
  const slots: SlotOrder[] = [];
  if (withWorst) {
    const w = worstCaseOrder(lo, hi, depth);
    for (const c of w.order) taken.add(c.D);
    slots.push({ slot: `${prefix}-b${j}-w`, bin: j, role: "worst", position: 0, candidates: w.order });
  }
  const s = new Stream(label);
  for (let i = 1; i <= seeded; i++) {
    const u = lo + s.below(hi - lo);
    const cands: { D: number; inert: number }[] = [];
    let start = u;
    while (cands.length < depth) {
      const D = nextFundamental(start, lo, hi, taken);
      if (D === null) break;
      cands.push({ D, inert: inertCount(D) });
      taken.add(D);
      start = D + 1 < hi ? D + 1 : lo;
    }
    slots.push({ slot: `${prefix}-b${j}-s${i}`, bin: j, role: "seeded", position: i, candidates: cands, draw: u });
  }
  return slots;
}
