/**
 * Exact binary fixed-point arithmetic on BigInt, used ONLY to generate constant tables once (Riemann–Siegel Ψ
 * Taylor coefficients, Bernoulli numbers, the spectral quarter-wave cosine table). A value v is the integer
 * round-toward-minus-infinity of v·2^bits. Every operation is exact integer arithmetic, so a generated table is
 * bit-identical on every conforming JavaScript engine; none of it depends on Math.sin/cos/log, whose last bits are
 * implementation-defined.
 *
 * ES2017 target: no bigint literals; constants come from BigInt(number) on small exact integers.
 */

export const B0 = BigInt(0);
export const B1 = BigInt(1);
export const B2 = BigInt(2);

export interface Fixed {
  bits: number;
  one: bigint;
}

export function fixed(bits: number): Fixed {
  if (!Number.isInteger(bits) || bits < 32 || bits > 4096) throw new RangeError("fixed-point bits out of range");
  return { bits, one: B1 << BigInt(bits) };
}

export function fromInt(f: Fixed, n: number): bigint {
  if (!Number.isSafeInteger(n)) throw new RangeError("fromInt needs a safe integer");
  return BigInt(n) << BigInt(f.bits);
}

/** a·b (floor). */
export function mul(f: Fixed, a: bigint, b: bigint): bigint {
  return (a * b) >> BigInt(f.bits);
}

/** a/b (truncated toward zero; b ≠ 0). */
export function div(f: Fixed, a: bigint, b: bigint): bigint {
  return (a << BigInt(f.bits)) / b;
}

/** a / n for a small integer n (truncated). */
export function divInt(a: bigint, n: number): bigint {
  return a / BigInt(n);
}

/** atan(1/x) for an integer x ≥ 2 by its alternating series. */
function atanInv(f: Fixed, x: number): bigint {
  const xx = BigInt(x) * BigInt(x);
  let term = f.one / BigInt(x);
  let sum = term;
  let k = 1;
  while (term !== B0) {
    term = term / xx;
    const t = term / BigInt(2 * k + 1);
    sum = k % 2 === 1 ? sum - t : sum + t;
    k++;
  }
  return sum;
}

/** π by Machin's formula: π = 16·atan(1/5) − 4·atan(1/239). Guard bits are the caller's business. */
export function pi(f: Fixed): bigint {
  return BigInt(16) * atanInv(f, 5) - BigInt(4) * atanInv(f, 239);
}

/** cos and sin of a fixed-point angle |x| ≤ 4 by their Taylor series (exact integer steps). */
export function cosSin(f: Fixed, x: bigint): { cos: bigint; sin: bigint } {
  const x2 = mul(f, x, x);
  let c = f.one;
  let s = x;
  let termC = f.one;
  let termS = x;
  for (let n = 1; n < 400; n++) {
    termC = -mul(f, termC, x2) / BigInt((2 * n - 1) * (2 * n));
    termS = -mul(f, termS, x2) / BigInt((2 * n) * (2 * n + 1));
    if (termC === B0 && termS === B0) break;
    c += termC;
    s += termS;
  }
  return { cos: c, sin: s };
}

/** Nearest double to a fixed-point value (correct to well below one double ulp for |v| < 2^900). */
export function toNumber(f: Fixed, v: bigint): number {
  if (v === B0) return 0;
  const neg = v < B0;
  const a = neg ? -v : v;
  const len = a.toString(2).length;
  // Keep 64 significant bits, then scale; the result is within 2^-63 relative of v.
  const drop = Math.max(0, len - 64);
  const top = Number(a >> BigInt(drop));
  const value = top * Math.pow(2, drop - f.bits);
  return neg ? -value : value;
}

/** Round a fixed-point value to the nearest integer (ties away from zero), as a bigint. */
export function roundToInt(f: Fixed, v: bigint): bigint {
  const half = f.one >> B1;
  return v >= B0 ? (v + half) >> BigInt(f.bits) : -((-v + half) >> BigInt(f.bits));
}

/**
 * Exact Bernoulli numbers B_0..B_n as reduced rationals [num, den] (Akiyama–Tanigawa), with B_1 = +1/2
 * convention irrelevant here (only even indices are used).
 */
export function bernoulli(n: number): Array<[bigint, bigint]> {
  const gcd = (a: bigint, b: bigint): bigint => {
    a = a < B0 ? -a : a;
    b = b < B0 ? -b : b;
    while (b !== B0) { const t = a % b; a = b; b = t; }
    return a;
  };
  const out: Array<[bigint, bigint]> = [];
  const aNum: bigint[] = [];
  const aDen: bigint[] = [];
  for (let m = 0; m <= n; m++) {
    aNum[m] = B1;
    aDen[m] = BigInt(m + 1);
    for (let j = m; j >= 1; j--) {
      // a[j-1] = j * (a[j-1] - a[j])
      let num = (aNum[j - 1] * aDen[j] - aNum[j] * aDen[j - 1]) * BigInt(j);
      let den = aDen[j - 1] * aDen[j];
      const g = gcd(num, den);
      if (g !== B0) { num /= g; den /= g; }
      aNum[j - 1] = num;
      aDen[j - 1] = den;
    }
    out.push([aNum[0], aDen[0]]);
  }
  return out;
}
