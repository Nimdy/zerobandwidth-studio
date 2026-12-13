/**
 * H-CRYPTO-2 / H-ZK-3′: the discrete Fourier transform over a finite abelian group Z/n1 × … × Z/nk, for ARBITRARY n_i
 * (no numpy on the Spark, so it lives here). A 1-D transform of length n is an iterative radix-2 FFT when n is a power
 * of two, a direct O(n²) sum when n ≤ 16, and Bluestein's chirp-z transform (through a power-of-two FFT of length
 * ≥ 2n − 1) otherwise. The k-dimensional transform applies the 1-D transform along each axis (row-major layout, axis
 * 0 slowest), so it is exact up to floating-point rounding for every group shape.
 *
 * Convention: dft(re, im, shape, sign) computes, in place,
 *     X[k] = Σ_x x[x] · exp(sign · 2πi · Σ_j k_j x_j / n_j),
 * with no normalisation. The class-group walk uses sign = +1 for λ_χ (χ_k(x) = exp(2πi Σ k_j x_j / n_j)) and
 * sign = −1 for the inverse sum.
 */

interface Pow2Plan { n: number; cos: Float64Array; sin: Float64Array; rev: Uint32Array }
interface BluesteinPlan { n: number; m: number; p2: Pow2Plan; wr: Float64Array; wi: Float64Array; br: Float64Array; bi: Float64Array; ar: Float64Array; ai: Float64Array }

const pow2Plans = new Map<number, Pow2Plan>();
const blueSteinPlans = new Map<string, BluesteinPlan>();

function pow2Plan(n: number): Pow2Plan {
  let p = pow2Plans.get(n);
  if (p) return p;
  const half = n >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const rev = new Uint32Array(n);
  let bits = 0;
  while ((1 << bits) < n) bits++;
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    rev[i] = r;
  }
  p = { n, cos, sin, rev };
  pow2Plans.set(n, p);
  return p;
}

/** In-place radix-2 FFT of length n = 2^b: X[k] = Σ x[j] exp(sign·2πi jk/n). */
function fftPow2(re: Float64Array, im: Float64Array, sign: number, plan: Pow2Plan): void {
  const { n, cos, sin, rev } = plan;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0, t = 0; k < halfSize; k++, t += step) {
        const wr = cos[t];
        const wi = sign * sin[t];
        const a = start + k;
        const b = a + halfSize;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

function bluesteinPlan(n: number, sign: number): BluesteinPlan {
  const key = `${n}/${sign}`;
  let p = blueSteinPlans.get(key);
  if (p) return p;
  let m = 1;
  while (m < 2 * n - 1) m <<= 1;
  const p2 = pow2Plan(m);
  // w_j = exp(sign·πi j²/n) (j² taken mod 2n, exactly, before the angle is formed).
  const wr = new Float64Array(n);
  const wi = new Float64Array(n);
  const twoN = 2 * n;
  for (let j = 0; j < n; j++) {
    const q = Number((BigInt(j) * BigInt(j)) % BigInt(twoN));
    const ang = (Math.PI * q) / n;
    wr[j] = Math.cos(ang);
    wi[j] = sign * Math.sin(ang);
  }
  // b_j = conj(w_j) for |j| < n (circular), transformed once.
  const br = new Float64Array(m);
  const bi = new Float64Array(m);
  br[0] = wr[0]; bi[0] = -wi[0];
  for (let j = 1; j < n; j++) {
    br[j] = wr[j]; bi[j] = -wi[j];
    br[m - j] = wr[j]; bi[m - j] = -wi[j];
  }
  fftPow2(br, bi, -1, p2);
  p = { n, m, p2, wr, wi, br, bi, ar: new Float64Array(m), ai: new Float64Array(m) };
  blueSteinPlans.set(key, p);
  return p;
}

/**
 * X[k] = Σ_j x[j] exp(sign·2πi jk/n) = conj... via jk = (j² + k² − (k−j)²)/2:
 * X[k] = w_k · Σ_j (x_j w_j) · conj(w_{k−j}), w_j = exp(sign·πi j²/n).
 */
function fftBluestein(re: Float64Array, im: Float64Array, sign: number): void {
  const n = re.length;
  const p = bluesteinPlan(n, sign);
  const { m, p2, wr, wi, br, bi, ar, ai } = p;
  ar.fill(0); ai.fill(0);
  for (let j = 0; j < n; j++) {
    ar[j] = re[j] * wr[j] - im[j] * wi[j];
    ai[j] = re[j] * wi[j] + im[j] * wr[j];
  }
  fftPow2(ar, ai, -1, p2);
  for (let i = 0; i < m; i++) {
    const xr = ar[i] * br[i] - ai[i] * bi[i];
    const xi = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = xr; ai[i] = xi;
  }
  fftPow2(ar, ai, 1, p2);
  const inv = 1 / m;
  for (let k = 0; k < n; k++) {
    const cr = ar[k] * inv;
    const ci = ai[k] * inv;
    re[k] = cr * wr[k] - ci * wi[k];
    im[k] = cr * wi[k] + ci * wr[k];
  }
}

function dftNaive(re: Float64Array, im: Float64Array, sign: number): void {
  const n = re.length;
  const or = new Float64Array(n);
  const oi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let j = 0; j < n; j++) {
      const ang = (sign * 2 * Math.PI * ((j * k) % n)) / n;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      sr += re[j] * c - im[j] * s;
      si += re[j] * s + im[j] * c;
    }
    or[k] = sr; oi[k] = si;
  }
  re.set(or); im.set(oi);
}

/** In-place 1-D transform of any length n ≥ 1. */
export function dft1(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const n = re.length;
  if (im.length !== n) throw new RangeError("dft1: re and im differ in length");
  if (n <= 1) return;
  if ((n & (n - 1)) === 0) fftPow2(re, im, sign, pow2Plan(n));
  else if (n <= 16) dftNaive(re, im, sign);
  else fftBluestein(re, im, sign);
}

/** Row-major strides of a group shape (axis 0 slowest). */
export function stridesOf(shape: readonly number[]): number[] {
  const s = new Array(shape.length).fill(1);
  for (let j = shape.length - 2; j >= 0; j--) s[j] = s[j + 1] * shape[j + 1];
  return s;
}

/** In-place k-dimensional transform over Z/shape[0] × … (row-major); see the module header for the convention. */
export function dftGroup(re: Float64Array, im: Float64Array, shape: readonly number[], sign: 1 | -1): void {
  const h = shape.reduce((a, b) => a * b, 1);
  if (re.length !== h || im.length !== h) throw new RangeError(`dftGroup: arrays of length ${re.length} for a group of order ${h}`);
  if (shape.length === 1) { dft1(re, im, sign); return; }
  const strides = stridesOf(shape);
  for (let axis = 0; axis < shape.length; axis++) {
    const n = shape[axis];
    if (n === 1) continue;
    const stride = strides[axis];
    const lr = new Float64Array(n);
    const li = new Float64Array(n);
    const outer = h / (n * stride);
    for (let o = 0; o < outer; o++) {
      for (let inner = 0; inner < stride; inner++) {
        const base = o * n * stride + inner;
        for (let t = 0; t < n; t++) { lr[t] = re[base + t * stride]; li[t] = im[base + t * stride]; }
        dft1(lr, li, sign);
        for (let t = 0; t < n; t++) { re[base + t * stride] = lr[t]; im[base + t * stride] = li[t]; }
      }
    }
  }
}

/** The reference O(h²) transform (tests and controls only). */
export function dftGroupNaive(re: Float64Array, im: Float64Array, shape: readonly number[], sign: 1 | -1): { re: Float64Array; im: Float64Array } {
  const h = re.length;
  const r = shape.length;
  const coords = (i: number) => { const c = new Array(r); let x = i; for (let j = r - 1; j >= 0; j--) { c[j] = x % shape[j]; x = Math.floor(x / shape[j]); } return c; };
  const C = Array.from({ length: h }, (_, i) => coords(i));
  const or = new Float64Array(h);
  const oi = new Float64Array(h);
  for (let k = 0; k < h; k++) {
    let sr = 0;
    let si = 0;
    for (let x = 0; x < h; x++) {
      let phase = 0;
      for (let j = 0; j < r; j++) phase += ((C[k][j] * C[x][j]) % shape[j]) / shape[j];
      const ang = sign * 2 * Math.PI * phase;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      sr += re[x] * c - im[x] * s;
      si += re[x] * s + im[x] * c;
    }
    or[k] = sr; oi[k] = si;
  }
  return { re: or, im: oi };
}
