/**
 * Polynomial arithmetic for H-ZK-1 instances. A polynomial is its coefficient array, constant term first.
 *  - Z_q[x]/(phi) with phi MONIC of degree n and a prime q < 2^26 (so every product of two residues is exact in a
 *    double): multiplication, evaluation at a root, the multiplication matrix, inversion (extended Euclid over F_q).
 *  - Exact Z[x]/(phi) multiplication in BigInt (used by the attack success checks, which must never round).
 */

export const MAX_Q = 1 << 26;

export function mod(a: number, q: number): number {
  const r = a % q;
  return r < 0 ? r + q : r;
}

export function centered(a: number, q: number): number {
  const r = mod(a, q);
  return r > (q - 1) / 2 ? r - q : r;
}

function assertQ(q: number): void {
  if (!Number.isSafeInteger(q) || q < 2 || q >= MAX_Q) throw new RangeError(`modulus ${q} outside [2, 2^26)`);
}

/** a·b mod (q, phi); a, b reduced residues of length n; phi monic of degree n (length n + 1, phi[n] = 1). */
export function mulMod(a: readonly number[], b: readonly number[], phi: readonly number[], q: number): number[] {
  assertQ(q);
  const n = phi.length - 1;
  const prod = new Array<number>(2 * n - 1).fill(0);
  for (let i = 0; i < n; i++) {
    const ai = a[i];
    if (ai === 0) continue;
    for (let j = 0; j < n; j++) prod[i + j] = (prod[i + j] + ai * b[j]) % q;
  }
  return reduceMod(prod, phi, q);
}

/** Reduce a polynomial (any length) modulo (q, phi). */
export function reduceMod(p: readonly number[], phi: readonly number[], q: number): number[] {
  const n = phi.length - 1;
  const r = p.map((c) => mod(c, q));
  for (let k = r.length - 1; k >= n; k--) {
    const c = r[k];
    if (c === 0) continue;
    // x^k = x^(k−n)·x^n ≡ −x^(k−n)·(phi − x^n)
    for (let i = 0; i < n; i++) r[k - n + i] = mod(r[k - n + i] - c * phi[i], q);
    r[k] = 0;
  }
  const out = r.slice(0, n);
  while (out.length < n) out.push(0);
  return out;
}

/** p(alpha) mod q (Horner). */
export function evalMod(p: readonly number[], alpha: number, q: number): number {
  let acc = 0;
  for (let i = p.length - 1; i >= 0; i--) acc = mod(acc * alpha + p[i], q);
  return acc;
}

/** The n×n matrix (rows = output coefficient, columns = j) of multiplication by a: column j = a·x^j mod (q, phi). */
export function mulMatrix(a: readonly number[], phi: readonly number[], q: number): number[][] {
  const n = phi.length - 1;
  const cols: number[][] = [];
  let cur = reduceMod(a, phi, q);
  for (let j = 0; j < n; j++) {
    cols.push(cur);
    cur = reduceMod([0, ...cur], phi, q);
  }
  return Array.from({ length: n }, (_, i) => cols.map((c) => c[i]));
}

function modInverse(a: number, q: number): number {
  let [r0, r1] = [mod(a, q), q];
  let [s0, s1] = [1, 0];
  while (r1 !== 0) {
    const t = Math.floor(r0 / r1);
    [r0, r1] = [r1, r0 - t * r1];
    [s0, s1] = [s1, s0 - t * s1];
  }
  if (r0 !== 1) throw new RangeError("not invertible");
  return mod(s0, q);
}

function trim(p: number[]): number[] {
  let k = p.length;
  while (k > 0 && p[k - 1] === 0) k--;
  return p.slice(0, k);
}

/** Polynomial division over F_q: returns [quotient, remainder]; b nonzero (trimmed). */
function divModQ(a: number[], b: number[], q: number): [number[], number[]] {
  const r = a.map((c) => mod(c, q));
  const db = b.length - 1;
  const inv = modInverse(b[db], q);
  const quo = new Array<number>(Math.max(0, r.length - db)).fill(0);
  for (let k = r.length - 1; k >= db; k--) {
    const c = (r[k] * inv) % q;
    if (c === 0) continue;
    quo[k - db] = c;
    for (let i = 0; i <= db; i++) r[k - db + i] = mod(r[k - db + i] - c * b[i], q);
  }
  return [trim(quo), trim(r.slice(0, db))];
}

function polySubMulQ(a: number[], c: number[], d: number[], q: number): number[] {
  // a − c·d over F_q
  const out = [...a];
  for (let i = 0; i < c.length; i++) for (let j = 0; j < d.length; j++) {
    while (out.length <= i + j) out.push(0);
    out[i + j] = mod(out[i + j] - c[i] * d[j], q);
  }
  return trim(out);
}

/** a^(−1) in F_q[x]/(phi), or null when gcd(a, phi) ≠ 1 over F_q. */
export function invMod(a: readonly number[], phi: readonly number[], q: number): number[] | null {
  assertQ(q);
  const n = phi.length - 1;
  let r0 = trim(phi.map((c) => mod(c, q)));
  let r1 = trim(a.map((c) => mod(c, q)));
  let t0: number[] = [];
  let t1: number[] = [1];
  if (!r1.length) return null;
  while (r1.length) {
    const [quo, rem] = divModQ(r0, r1, q);
    const t2 = polySubMulQ(t0, quo, t1, q);
    r0 = r1; r1 = rem; t0 = t1; t1 = t2;
  }
  if (r0.length !== 1) return null; // gcd of positive degree
  const inv = modInverse(r0[0], q);
  const out = reduceMod(t0.map((c) => c * inv), phi, q);
  while (out.length < n) out.push(0);
  return out;
}

/** Exact product in Z[x]/(phi) over BigInt (phi monic). */
export function mulExact(a: readonly bigint[], b: readonly bigint[], phi: readonly bigint[]): bigint[] {
  const n = phi.length - 1;
  const prod = new Array<bigint>(a.length + b.length - 1).fill(BigInt(0));
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) prod[i + j] += a[i] * b[j];
  for (let k = prod.length - 1; k >= n; k--) {
    const c = prod[k];
    if (c === BigInt(0)) continue;
    for (let i = 0; i < n; i++) prod[k - n + i] -= c * phi[i];
    prod[k] = BigInt(0);
  }
  const out = prod.slice(0, n);
  while (out.length < n) out.push(BigInt(0));
  return out;
}

export const toBig = (p: readonly number[]): bigint[] => p.map((c) => BigInt(c));

/** Roots of phi mod q, ascending (brute force; q is small in this study). */
export function rootsMod(phi: readonly number[], q: number): number[] {
  const out: number[] = [];
  for (let a = 0; a < q; a++) if (evalMod(phi, a, q) === 0) out.push(a);
  return out;
}

/** Multiplicative order of a mod prime q (a ≠ 0). */
export function orderMod(a: number, q: number): number {
  let x = mod(a, q);
  if (x === 0) throw new RangeError("order of 0");
  let k = 1;
  let y = x;
  while (y !== 1) { y = (y * x) % q; k++; if (k > q) throw new Error("order overflow"); }
  return k;
}

export function isPrime(q: number): boolean {
  if (q < 2) return false;
  if (q % 2 === 0) return q === 2;
  for (let d = 3; d * d <= q; d += 2) if (q % d === 0) return false;
  return true;
}

/** Polynomial from PARI's text form in x with integer coefficients (e.g. "x^16 + 3*x^7 - 2"). */
export function parsePariPoly(s: string): number[] {
  const terms = s.replace(/\s+/g, "").replace(/-/g, "+-").split("+").filter((t) => t.length);
  const coeffs: number[] = [];
  for (const t of terms) {
    const m = /^(-?)(\d*)\*?(x(?:\^(\d+))?)?$/.exec(t);
    if (!m) throw new Error(`cannot parse term ${t}`);
    const sign = m[1] ? -1 : 1;
    const c = m[2] === "" ? 1 : Number(m[2]);
    const e = m[3] ? (m[4] ? Number(m[4]) : 1) : 0;
    while (coeffs.length <= e) coeffs.push(0);
    coeffs[e] += sign * c;
  }
  return coeffs;
}

/** PARI text of an integer polynomial (constant term first). */
export function toPari(p: readonly (number | bigint)[], v = "x"): string {
  const parts: string[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const c = BigInt(p[i]);
    if (c === BigInt(0)) continue;
    parts.push(`${c < BigInt(0) ? "-" : "+"}${c < BigInt(0) ? -c : c}${i ? `*${v}^${i}` : ""}`);
  }
  return parts.length ? parts.join("").replace(/^\+/, "") : "0";
}
