/**
 * H-CRYPTO-2 / H-ZK-4 IN THE LAB: KEY-SPACE INJECTIVITY CERTIFICATES (pure, browser-safe, exact BigInt arithmetic).
 *
 * The mathematics is the recorded run's, ported, not new (docs/riemann/research/H-CRYPTO-2-H-ZK-4-results-2026-12-03.md):
 *  - THEOREM T (§1). p > 3 prime, p ≡ 3 (mod 4), O = Z[√−p], l_i = (ℓ_i, π − 1) for distinct odd primes ℓ_i | p + 1.
 *    For v ≠ 0 let k = min ν₂(v_i) over v_i ≠ 0, u = v / 2^k and N(u) = ∏ ℓ_i^|u_i|. If ∏ l_i^v_i is principal then
 *    N(u) ≥ p + 4. So W(K) = max over e ≠ e′ in K of N(u(e − e′)) < p + 4 certifies that distinct keys of K give
 *    distinct floor curves.
 *  - THE CERTIFICATE by CLOSED FORMS per block type: a line-by-line port of scripts/riemann/research/injcert-closed.gp
 *    (perprime S; CTIDH 1-norm ball; WOMBat support ≤ M or = M), which the run checked against the exact dynamic
 *    programme of injcert.py on 184 published and 616 toy sets.
 *  - THE TOY CLASS COMPUTATION: a port of injcert-toy.gp. cl(Z[√−p]) is the form class group of discriminant
 *    D = −4p; reduced primitive forms are unique representatives. Each l_i is a fixed prime form of norm ℓ_i (the
 *    other choice negates a coordinate, which changes neither W nor the collision structure). Every key is placed by
 *    a depth-first search that carries the partial product; keys sharing a reduced form collide, and every colliding
 *    pair's N(u(e − e′)) is compared with p + 4.
 *  - PANEL T (prereg §3): for n = 3…7, ℓ = the first n odd primes, P = ∏ ℓ, p = 4·f·P − 1 prime, the first two f of
 *    each parity — a port of injcert.py `toy_primes`, and its families (`toy_sets`).
 *
 * A certificate is a sufficient condition for injectivity: "not certified" is not a collision. Nothing here is a
 * hardness, uniformity or post-quantum security statement. No GPU, no provider, no I/O.
 */

/** BigInt constants (the browser build targets ES2017, which has no BigInt literals). */
export const B0 = BigInt(0);
export const B1 = BigInt(1);
export const B2 = BigInt(2);
export const B4 = BigInt(4);
export const B8 = BigInt(8);

// ── Blocks ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type KeyBlock =
  | { readonly type: "perprime"; readonly q: number; readonly S: readonly number[] }
  | { readonly type: "ball"; readonly primes: readonly number[]; readonly r: number }
  | { readonly type: "wombat"; readonly primes: readonly number[]; readonly M: number; readonly exact: boolean };

export function blockPrimes(block: KeyBlock): readonly number[] {
  return block.type === "perprime" ? [block.q] : block.primes;
}

const big = (n: number | bigint): bigint => (typeof n === "bigint" ? n : BigInt(n));

function powBig(base: bigint, exponent: number): bigint {
  let result = B1;
  let b = base;
  let e = exponent;
  while (e > 0) { if (e & 1) result *= b; b *= b; e >>= 1; }
  return result;
}

function v2(n: number): number {
  let x = Math.abs(n);
  if (x === 0) return Infinity;
  let k = 0;
  while (x % 2 === 0) { x /= 2; k += 1; }
  return k;
}

/** Ranks a+1..b from the top of the ascending list L, multiplied (injcert-closed.gp `topprod`). */
function topprod(L: readonly number[], a: number, b: number): bigint {
  const n = L.length;
  let s = B1;
  for (let i = a + 1; i <= b; i += 1) s *= big(L[n - i]);
  return s;
}

/** [A, O] at level k for one block: A over admissible differences, O over those with an entry of valuation exactly k (B0: none). */
function perLevel(S: readonly number[], q: number, k: number): [bigint, bigint] {
  let A = 0;
  let O = -1;
  const st = 2 ** k;
  for (let i = 0; i < S.length; i += 1) {
    for (let j = 0; j < S.length; j += 1) {
      const d = Math.abs(S[i] - S[j]);
      if (d % st !== 0) continue;
      A = Math.max(A, d / st);
      if (d && v2(d) === k) O = Math.max(O, d / st);
    }
  }
  return [powBig(big(q), A), O < 0 ? B0 : powBig(big(q), O)];
}

function ballLevel(L: readonly number[], r: number, k: number): [bigint, bigint] {
  const N = L.length;
  const R = Math.floor((2 * r) / 2 ** k);
  const qN = big(L[N - 1]);
  const A = powBig(qN, R);
  let O: bigint;
  if (R === 0) O = B0;
  else if (R % 2) O = powBig(qN, R);
  else {
    O = powBig(qN, R - 1);
    if (N >= 2) { const w = powBig(qN, R - 1) * big(L[N - 2]); if (w > O) O = w; }
  }
  return [A, O];
}

function wombatLevel(L: readonly number[], M: number, exact: boolean, k: number): [bigint, bigint] {
  const N = L.length;
  if (k >= 2) return [B1, B0];
  if (k === 1) { const A = topprod(L, 0, M); return [A, M >= 1 ? A : B0]; }
  const top = topprod(L, 0, M);
  const A = top * top;
  let O = B0;
  for (let j = 0; j <= Math.min(M, N); j += 1) {
    const s = exact ? 2 * Math.min(M - j, N - M) : Math.min(N - j, 2 * (M - j));
    if (s >= 1) {
      const head = topprod(L, 0, j);
      const w = head * head * topprod(L, j, j + s);
      if (w > O) O = w;
    }
  }
  return [A, O];
}

const ascending = (xs: readonly number[]) => [...xs].sort((a, b) => a - b);

function blockLevel(block: KeyBlock, k: number): [bigint, bigint] {
  if (block.type === "perprime") return perLevel(block.S, block.q, k);
  if (block.type === "ball") return ballLevel(ascending(block.primes), block.r, k);
  return wombatLevel(ascending(block.primes), block.M, block.exact, k);
}

function maxSpan(blocks: readonly KeyBlock[]): number {
  let m = 0;
  for (const b of blocks) {
    if (b.type === "perprime") m = Math.max(m, Math.max(...b.S) - Math.min(...b.S));
    else if (b.type === "ball") m = Math.max(m, 2 * b.r);
    else m = Math.max(m, 2);
  }
  return m;
}

/** The highest 2-adic level a difference can have: floor(log₂ of the largest exponent span). */
export function maxLevel(blocks: readonly KeyBlock[]): number {
  const span = maxSpan(blocks);
  return span > 0 ? Math.floor(Math.log2(span) + 1e-12) : 0;
}

export interface LevelValue {
  readonly level: number;
  /** max over blocks of O_b · ∏_{b′ ≠ b} A_b′ at this level; null when no difference has valuation exactly this level. */
  readonly value: bigint | null;
  /** The (0-based) block that attains it. */
  readonly block: number | null;
}

/** The certificate's value at every level 0 … maxLevel (injcert-closed.gp `certW`, kept per level). */
export function levelValues(blocks: readonly KeyBlock[]): LevelValue[] {
  const out: LevelValue[] = [];
  for (let k = 0; k <= maxLevel(blocks); k += 1) {
    const lv = blocks.map((b) => blockLevel(b, k));
    let pa = B1;
    for (const [A] of lv) pa *= A;
    let best: bigint | null = null;
    let at: number | null = null;
    lv.forEach(([A, O], i) => {
      if (!O) return;
      const w = (pa / A) * O;
      if (best === null || w > best) { best = w; at = i; }
    });
    out.push({ level: k, value: best, block: at });
  }
  return out;
}

export interface Certificate {
  /** W(K) = max over distinct keys of N(u(e − e′)); B0 for a set with fewer than two keys. */
  readonly W: bigint;
  /** The 2-adic level of a maximising difference (the first, scanning levels upward), or null. */
  readonly level: number | null;
  readonly block: number | null;
}

export function certificate(blocks: readonly KeyBlock[]): Certificate {
  let best: Certificate = { W: B0, level: null, block: null };
  for (const lv of levelValues(blocks)) if (lv.value !== null && lv.value > best.W) best = { W: lv.value, level: lv.level, block: lv.block };
  return best;
}

function binomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return B0;
  let r = B1;
  for (let i = 0; i < k; i += 1) r = (r * big(n - i)) / big(i + 1);
  return r;
}

/** |K| exactly (injcert.py `key_count`). */
export function keyCount(blocks: readonly KeyBlock[]): bigint {
  let total = B1;
  for (const b of blocks) {
    if (b.type === "perprime") total *= big(new Set(b.S).size);
    else if (b.type === "ball") {
      let s = B0;
      for (let j = 0; j <= Math.min(b.primes.length, b.r); j += 1) s += binomial(b.primes.length, j) * B2 ** big(j) * binomial(b.r, j);
      total *= s;
    } else if (b.exact) total *= binomial(b.primes.length, b.M) * B2 ** big(b.M);
    else {
      let s = B0;
      for (let j = 0; j <= b.M; j += 1) s += binomial(b.primes.length, j) * B2 ** big(j);
      total *= s;
    }
  }
  return total;
}

/** log₂ of a positive integer: exact conversion up to 1,000 bits, then the top 1,000 bits (injcert.py `log2_int`). */
export function log2Big(n: bigint): number {
  if (n <= B0) return -Infinity;
  const bits = n.toString(2).length;
  if (bits <= 1000) return Math.log2(Number(n));
  return (bits - 1000) + Math.log2(Number(n >> big(bits - 1000)));
}

export const round4 = (x: number): number => Math.round(x * 1e4) / 1e4;

export interface Margin {
  readonly bound: bigint;
  readonly certified: boolean;
  readonly log2W: number;
  readonly log2Bound: number;
  /** log₂(p + 4) − log₂ W, rounded to 4 decimals: positive means certified. */
  readonly marginBits: number;
}

export function certifiedMargin(p: bigint, W: bigint): Margin {
  const bound = p + B4;
  const log2W = log2Big(W);
  const log2Bound = log2Big(bound);
  return { bound, certified: W < bound, log2W: round4(log2W), log2Bound: round4(log2Bound), marginBits: round4(log2Bound - log2W) };
}

// ── Binary quadratic forms of discriminant D = −4p (positive definite) ────────────────────────────────────────────

export interface Form { readonly a: bigint; readonly b: bigint; readonly c: bigint }

const floorDiv = (x: bigint, y: bigint): bigint => { const q = x / y; return (x % y !== B0 && (x < B0) !== (y < B0)) ? q - B1 : q; };
const mod = (x: bigint, m: bigint): bigint => { const r = x % m; return r < B0 ? r + m : r; };

/** The reduced form equivalent to f: |b| ≤ a ≤ c, and b ≥ 0 when |b| = a or a = c. */
export function reduceForm(f: Form): Form {
  let { a, b, c } = f;
  for (;;) {
    if (!(-a < b && b <= a)) {
      const r = floorDiv(a - b, B2 * a);
      const nb = b + B2 * r * a;
      c = a * r * r + b * r + c;
      b = nb;
    }
    if (a > c) { const t = a; a = c; c = t; b = -b; continue; }
    if (a === c && b < B0) b = -b;
    return { a, b, c };
  }
}

function egcd(x: bigint, y: bigint): [bigint, bigint, bigint] {
  let [r0, r1] = [x, y];
  let [s0, s1] = [B1, B0];
  let [t0, t1] = [B0, B1];
  while (r1 !== B0) {
    const q = floorDiv(r0, r1);
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return r0 < B0 ? [-s0, -t0, -r0] : [s0, t0, r0];
}

/** f1 · f2 (Cohen, A Course in Computational Algebraic Number Theory, Algorithm 5.4.7), reduced. */
export function composeForms(f1: Form, f2: Form, D: bigint): Form {
  const [g1, g2] = f1.a > f2.a ? [f2, f1] : [f1, f2];
  const s = (g1.b + g2.b) / B2;
  const n = g2.b - s;
  let y1: bigint;
  let d: bigint;
  if (g2.a % g1.a === B0) { y1 = B0; d = g1.a; } else { const [u, , g] = egcd(g2.a, g1.a); y1 = u; d = g; }
  let x2: bigint;
  let y2: bigint;
  let d1: bigint;
  if (s % d === B0) { y2 = -B1; x2 = B0; d1 = d; } else { const [u, v, g] = egcd(s, d); x2 = u; y2 = -v; d1 = g; }
  const v1 = g1.a / d1;
  const v2f = g2.a / d1;
  const r = mod(y1 * y2 * n - x2 * g2.c, v1);
  const b3 = g2.b + B2 * v2f * r;
  const a3 = v1 * v2f;
  const c3 = (b3 * b3 - D) / (B4 * a3);
  return reduceForm({ a: a3, b: b3, c: c3 });
}

export function inverseForm(f: Form): Form {
  return reduceForm({ a: f.a, b: -f.b, c: f.c });
}

export function identityForm(p: bigint): Form {
  return { a: B1, b: B0, c: p };
}

/** f^e (e may be negative), reduced. */
export function formPower(f: Form, e: number, D: bigint, p: bigint): Form {
  let result = identityForm(p);
  let base = e < 0 ? inverseForm(f) : f;
  let k = Math.abs(e);
  while (k > 0) {
    if (k & 1) result = composeForms(result, base, D);
    base = composeForms(base, base, D);
    k >>= 1;
  }
  return result;
}

/** A prime form of norm ℓ for D = −4p: (ℓ, b, c) with b even, b² ≡ D (mod 4ℓ), the least such b ≥ 0. */
export function primeForm(p: bigint, ell: number): Form {
  const D = -B4 * p;
  const l = big(ell);
  for (let b = B0; b < B2 * l; b += B2) {
    if (mod(b * b - D, B4 * l) === B0) return reduceForm({ a: l, b, c: (b * b - D) / (B4 * l) });
  }
  throw new Error(`${ell} does not split in Z[√−${p}]`);
}

const gcdNum = (x: number, y: number): number => { let a = Math.abs(x); let b = Math.abs(y); while (b) { const t = a % b; a = b; b = t; } return a; };

/** #cl(Z[√−p]): the reduced PRIMITIVE forms of discriminant −4p, counted (PARI `qfbclassno(-4p)` on the toy panel). */
export function classNumber(p: number): number {
  if (!Number.isSafeInteger(p) || p < 3 || p > 250_000_000) throw new RangeError("classNumber: p must be an integer in [3, 2.5e8]");
  let h = 0;
  const aMax = Math.floor(Math.sqrt((4 * p) / 3));
  for (let a = 1; a <= aMax; a += 1) {
    // b = 2β, c = (β² + p) / a; reduced: −a < b ≤ a, a ≤ c, b ≥ 0 when |b| = a or a = c.
    for (let beta = -Math.floor((a - 1) / 2); 2 * beta <= a; beta += 1) {
      const num = beta * beta + p;
      if (num % a !== 0) continue;
      const c = num / a;
      if (c < a) continue;
      const b = 2 * beta;
      if (a === c && b < 0) continue;
      if (gcdNum(gcdNum(a, b), c) !== 1) continue;
      h += 1;
    }
  }
  return h;
}

/** Every reduced primitive form of discriminant −4p, in a fixed order (for drawing a small class group; p ≤ 10⁶). */
export function reducedForms(p: number): Form[] {
  if (!Number.isSafeInteger(p) || p < 3 || p > 1_000_000) throw new RangeError("reducedForms: p must be an integer in [3, 10^6]");
  const out: Form[] = [];
  const aMax = Math.floor(Math.sqrt((4 * p) / 3));
  for (let a = 1; a <= aMax; a += 1) {
    for (let beta = -Math.floor((a - 1) / 2); 2 * beta <= a; beta += 1) {
      const num = beta * beta + p;
      if (num % a !== 0) continue;
      const c = num / a;
      if (c < a) continue;
      const b = 2 * beta;
      if (a === c && b < 0) continue;
      if (gcdNum(gcdNum(a, b), c) !== 1) continue;
      out.push({ a: big(a), b: big(b), c: big(c) });
    }
  }
  return out;
}

export const formKey = (f: Form): string => `${f.a},${f.b}`;

// ── Panel T and its key-set families ─────────────────────────────────────────────────────────────────────────────

export interface ToyPrime { readonly n: number; readonly f: number; readonly p: number; readonly ells: readonly number[]; readonly mod8: number }

function isPrimeSmall(n: number): boolean {
  if (n < 2) return false;
  if (n % 2 === 0) return n === 2;
  for (let d = 3; d * d <= n; d += 2) if (n % d === 0) return false;
  return true;
}

export function oddPrimes(count: number): number[] {
  const out: number[] = [];
  for (let n = 3; out.length < count; n += 2) if (out.every((q) => q * q > n || n % q !== 0)) out.push(n);
  return out;
}

let PANEL: readonly ToyPrime[] | null = null;

/** Panel T: 20 primes, n = 3…7, two f of each parity per n (injcert.py `toy_primes`, panel T, not the development panel). */
export function toyPanel(): readonly ToyPrime[] {
  if (PANEL) return PANEL;
  const out: ToyPrime[] = [];
  for (let n = 3; n <= 7; n += 1) {
    const ells = oddPrimes(n);
    const P = ells.reduce((x, y) => x * y, 1);
    for (const parity of ["odd", "even"] as const) {
      let f = parity === "odd" ? 1 : 2;
      let found = 0;
      while (found < 2) {
        const p = 4 * f * P - 1;
        if (isPrimeSmall(p)) { out.push({ n, f, p, ells, mod8: p % 8 }); found += 1; }
        f += 2;
      }
    }
  }
  PANEL = Object.freeze(out);
  return PANEL;
}

export function toyPrime(p: number): ToyPrime | null {
  return toyPanel().find((t) => t.p === p) ?? null;
}

const range = (lo: number, hi: number, step = 1): number[] => { const out: number[] = []; for (let x = lo; x <= hi; x += step) out.push(x); return out; };

/** The families of injcert.py `toy_sets`, in its order, for ℓ = ells (n = ells.length). */
export function toyFamilies(ells: readonly number[]): { readonly name: string; readonly blocks: readonly KeyBlock[] }[] {
  const n = ells.length;
  const pp = (S: number[]): KeyBlock[] => ells.map((q) => ({ type: "perprime", q, S }));
  const out: { name: string; blocks: KeyBlock[] }[] = [];
  for (let m = 1; m <= 4; m += 1) {
    out.push({ name: `box[-${m},${m}]`, blocks: pp(range(-m, m)) });
    out.push({ name: `[0,${m}]`, blocks: pp(range(0, m)) });
    out.push({ name: `S(${m})`, blocks: pp(range(-m, m, 2)) });
  }
  out.push({ name: "{-1,+1}", blocks: pp([-1, 1]) });
  for (let r = 1; r <= 8; r += 1) out.push({ name: `ball r=${r}`, blocks: [{ type: "ball", primes: [...ells], r }] });
  for (let M = 1; M <= n; M += 1) {
    out.push({ name: `wombat<=${M}`, blocks: [{ type: "wombat", primes: [...ells], M, exact: false }] });
    out.push({ name: `wombat==${M}`, blocks: [{ type: "wombat", primes: [...ells], M, exact: true }] });
  }
  return out;
}

export function toyFamilyBlocks(p: number, family: string): readonly KeyBlock[] | null {
  const t = toyPrime(p);
  if (!t) return null;
  return toyFamilies(t.ells).find((f) => f.name === family)?.blocks ?? null;
}

/** The explicit key list of one block (injcert-toy.gp `blockkeys`), in the block's prime order. */
function blockKeys(b: KeyBlock): number[][] {
  if (b.type === "perprime") return [...new Set(b.S)].sort((x, y) => x - y).map((e) => [e]);
  const n = b.primes.length;
  const lo = b.type === "ball" ? -b.r : -1;
  const hi = b.type === "ball" ? b.r : 1;
  const out: number[][] = [];
  const cur = new Array<number>(n).fill(lo);
  for (;;) {
    if (b.type === "ball") {
      if (cur.reduce((s, x) => s + Math.abs(x), 0) <= b.r) out.push([...cur]);
    } else {
      const support = cur.filter((x) => x !== 0).length;
      if (support <= b.M && (!b.exact || support === b.M)) out.push([...cur]);
    }
    let i = n - 1;
    while (i >= 0 && cur[i] === hi) { cur[i] = lo; i -= 1; }
    if (i < 0) break;
    cur[i] += 1;
  }
  return out;
}

/** Whether exponent vector e (in the blocks' concatenated prime order) is a key of K. */
export function isKey(blocks: readonly KeyBlock[], e: readonly number[]): boolean {
  let at = 0;
  for (const b of blocks) {
    const width = blockPrimes(b).length;
    const part = e.slice(at, at + width);
    at += width;
    if (part.length !== width || !part.every((x) => Number.isSafeInteger(x))) return false;
    if (b.type === "perprime") { if (!b.S.includes(part[0])) return false; continue; }
    if (b.type === "ball") { if (part.reduce((s, x) => s + Math.abs(x), 0) > b.r) return false; continue; }
    if (!part.every((x) => x >= -1 && x <= 1)) return false;
    const support = part.filter((x) => x !== 0).length;
    if (support > b.M || (b.exact && support !== b.M)) return false;
  }
  return at === e.length;
}

/** N(u(v)) for a nonzero difference v: u = v / 2^k with k the least 2-adic valuation of v's nonzero entries. */
export function normalizedNorm(v: readonly number[], ells: readonly number[]): bigint {
  let k = Infinity;
  for (const x of v) if (x) k = Math.min(k, v2(x));
  if (k === Infinity) return B1;
  let n = B1;
  const scale = 2 ** k;
  v.forEach((x, i) => { if (x) n *= powBig(big(ells[i]), Math.abs(x) / scale); });
  return n;
}

/** The governed toy computation's bound on |K| (the panel's sets with at most 20,000 keys). */
export const TOY_MAX_KEYS = 20_000;
/** A bound on the colliding pairs compared exactly (about a minute of work); panel T's largest set within TOY_MAX_KEYS has 174,377. */
export const TOY_MAX_PAIRS = 25_000_000;

export interface ToyClass {
  readonly form: Form;
  /** The keys landing on this class (exponent vectors, in the blocks' concatenated prime order). */
  readonly members: readonly (readonly number[])[];
}

export interface ToyResult {
  readonly p: number;
  readonly family: string;
  readonly ells: readonly number[];
  readonly keys: number;
  readonly keysPlaced: number;
  readonly classes: number;
  /** Classes hit by two or more keys, in discovery order. */
  readonly colliding: readonly (ToyClass & { readonly pairs: number; readonly minPairNorm: bigint | null; readonly violations: number })[];
  readonly collidingPairs: number;
  readonly pairsCompared: number;
  /** Colliding pairs with N(u) < p + 4: Theorem T says there are none. */
  readonly violations: number;
  readonly minCollisionN: bigint | null;
  readonly certificate: Certificate;
  readonly margin: Margin;
  readonly stoppedBy: "completed" | "deadline" | "pair_cap";
  /** Every key's class (index into `classOrder`), when asked for (the browser sketch). */
  readonly assignment: readonly number[] | null;
  readonly classOrder: readonly Form[] | null;
}

/** Why a governed toy request is refused (null: admissible): p from panel T, a family of that prime, at most TOY_MAX_KEYS keys. */
export function toyKeySpaceRequestProblem(p: unknown, family: unknown): "toy_p" | "toy_family" | "toy_keys" | null {
  if (typeof p !== "number" || !Number.isSafeInteger(p) || !toyPrime(p)) return "toy_p";
  if (typeof family !== "string") return "toy_family";
  const blocks = toyFamilyBlocks(p, family);
  if (!blocks) return "toy_family";
  return keyCount(blocks) > BigInt(TOY_MAX_KEYS) ? "toy_keys" : null;
}

/**
 * Place every key of a toy set on its class and compare every colliding pair with p + 4 (injcert-toy.gp `runset`).
 * Bounded: |K| ≤ maxKeys (refused above it), colliding pairs compared exactly up to TOY_MAX_PAIRS, an optional
 * deadline (performance.now() milliseconds) checked between keys.
 */
export function toyKeySpace(p: number, family: string, options: {
  readonly maxKeys?: number; readonly deadlineMs?: number; readonly now?: () => number; readonly onProgress?: (placed: number) => void; readonly withAssignment?: boolean;
} = {}): ToyResult {
  const t = toyPrime(p);
  const blocks = toyFamilyBlocks(p, family);
  if (!t || !blocks) throw new RangeError(`no panel-T set ${family} at p = ${p}`);
  const total = Number(keyCount(blocks));
  if (total > (options.maxKeys ?? TOY_MAX_KEYS)) throw new RangeError(`${family} at p = ${p} has ${total} keys (more than ${options.maxKeys ?? TOY_MAX_KEYS})`);
  const P = big(p);
  const D = -B4 * P;
  const ells = blocks.flatMap((b) => [...blockPrimes(b)]);
  const forms = ells.map((q) => primeForm(P, q));
  // Powers needed per prime: every exponent its block allows.
  const span = Math.max(...blocks.map((b) => (b.type === "perprime" ? Math.max(...b.S.map(Math.abs)) : b.type === "ball" ? b.r : 1)));
  const powers = forms.map((f) => {
    const m = new Map<number, Form>();
    for (let e = -span; e <= span; e += 1) m.set(e, formPower(f, e, D, P));
    return m;
  });
  const perBlock = blocks.map(blockKeys);
  const seen = new Map<string, { form: Form; members: number[][]; index: number }>();
  const classOrder: Form[] = [];
  const assignment: number[] | null = options.withAssignment ? [] : null;
  const now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  let placed = 0;
  let stopped: ToyResult["stoppedBy"] = "completed";
  // Depth-first, in the GP engine's order: block by block, keys in each block's order.
  const visit = (j: number, g: Form, e: number[]): boolean => {
    if (j === blocks.length) {
      const key = formKey(g);
      let entry = seen.get(key);
      if (!entry) { entry = { form: g, members: [], index: classOrder.length }; seen.set(key, entry); classOrder.push(g); }
      entry.members.push(e);
      assignment?.push(entry.index);
      placed += 1;
      if (placed % 512 === 0) {
        options.onProgress?.(placed);
        if (options.deadlineMs !== undefined && now() > options.deadlineMs) { stopped = "deadline"; return false; }
      }
      return true;
    }
    const off = e.length;
    for (const x of perBlock[j]) {
      let h = g;
      for (let i = 0; i < x.length; i += 1) if (x[i]) h = composeForms(h, powers[off + i].get(x[i])!, D);
      if (!visit(j + 1, h, [...e, ...x])) return false;
    }
    return true;
  };
  visit(0, identityForm(P), []);
  options.onProgress?.(placed);
  const bound = P + B4;
  const colliding: ToyResult["colliding"][number][] = [];
  let collidingPairs = 0;
  let pairsCompared = 0;
  let violations = 0;
  let minN: bigint | null = null;
  for (const entry of seen.values()) {
    const m = entry.members;
    if (m.length < 2) continue;
    const pairs = (m.length * (m.length - 1)) / 2;
    collidingPairs += pairs;
    let classMin: bigint | null = null;
    let classViolations = 0;
    for (let a = 0; a < m.length && stopped !== "pair_cap"; a += 1) {
      for (let c = a + 1; c < m.length; c += 1) {
        if (pairsCompared >= TOY_MAX_PAIRS) { stopped = stopped === "completed" ? "pair_cap" : stopped; break; }
        pairsCompared += 1;
        const v = m[a].map((x, i) => x - m[c][i]);
        const nv = normalizedNorm(v, ells);
        if (nv < bound) classViolations += 1;
        if (classMin === null || nv < classMin) classMin = nv;
      }
    }
    violations += classViolations;
    if (classMin !== null && (minN === null || classMin < minN)) minN = classMin;
    colliding.push({ form: entry.form, members: m, pairs, minPairNorm: classMin, violations: classViolations });
  }
  const cert = certificate(blocks);
  return {
    p, family, ells, keys: total, keysPlaced: placed, classes: seen.size, colliding, collidingPairs, pairsCompared, violations, minCollisionN: minN,
    certificate: cert, margin: certifiedMargin(P, cert.W), stoppedBy: stopped, assignment, classOrder: options.withAssignment ? classOrder : null,
  };
}
