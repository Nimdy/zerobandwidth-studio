/**
 * H-CRYPTO-2 / H-ZK-3′: THE WALK (preregistration §2) on Cl_K of an imaginary quadratic field, exactly.
 *
 *  - P_B: every prime ideal 𝔭 ∤ d of norm ≤ B — both primes above each split p ≤ B (classes v and −v) and each inert p
 *    with p² ≤ B (class 0). One step multiplies by [𝔭], 𝔭 uniform in P_B; not lazy.
 *  - The FINE GRID (PC-6) is the increasing list of distinct prime-ideal norms (a split p or an inert p²; they never
 *    coincide); grid point g holds the first gridCount[g] ideals.
 *  - λ_χ(B) = |P_B|⁻¹ Σ_{𝔭∈P_B} χ([𝔭]) for every χ by one group DFT (fft.ts, sign +1) of the class histogram. Real,
 *    since P_B is closed under conjugation; the largest |imaginary part| is recorded as a rounding diagnostic.
 *  - λ*(B) = max_{χ≠1} |λ_χ(B)| (literal, §2). Generation and the parity obstruction are decided EXACTLY (group.ts):
 *    P_B generates iff [Cl_K : ⟨P_B⟩] = 1; parity iff it generates and the even-step group H2 = ⟨v_𝔭 + v_𝔮⟩ has index 2
 *    (then exactly one χ0 has λ = −1, verified on every ideal). The EFFECTIVE spectrum drops U = {1} or {1, χ0}.
 *  - TV_N = ½ Σ_x |P^N(x) − π_N(x)| by one inverse DFT of λ^N over χ ∉ U (π uniform on Cl_K; for parity, N even and
 *    π uniform on H2). Not generated: the walk does not mix on Cl_K and N* is reported as null (PC-7).
 *  - N*(ε) = least N (even under parity) with TV_N ≤ ε, by doubling then bisection (TV_N is non-increasing in N for a
 *    Markov chain, and for its even-step chain). The bracket: N*_low = ⌈log(1/(2ε))/log(1/λ*_eff)⌉ (from
 *    TV_N ≥ ½|λ_χ|^N) and N*_up = least N with ½·(Σ_{χ∉U} λ_χ^{2N})^{1/2} ≤ ε (Cauchy–Schwarz + Parseval).
 *  - B*_mix(δ): the least fine-grid B with λ*(B) ≤ δ (+1e-12, PC-8). Exact skip-ahead: adding j ideals moves any
 *    |λ_χ| by at most (from c to c + j ideals) |λ'| ≥ (c|λ| − j)/(c + j) and |λ'| ≤ (c|λ| + j)/(c + j), so grid points
 *    that cannot cross are skipped, and near a crossing only the characters that can still exceed δ are updated one
 *    ideal at a time; every other point is a full DFT.
 */
import { dftGroup } from "./fft.ts";
import { BO, ClassGroup, SubgroupTracker } from "./group.ts";

export const LAMBDA_TOL = 1e-12;
export const N_CAP = 1 << 24;

export interface FieldClassData {
  d: number;
  cyc: number[];
  /** Split primes p ≤ bMax in increasing order, with the class (bnfisprincipal(…, 0) on bnf.gen) of one prime above p. */
  split: number[];
  logs: number[][];
  /** Inert primes p with p² ≤ bMax. */
  inert: number[];
  bMax: number;
}

export interface NStarResult { nStar: number | null; evaluations: number; tvAtNStar: number | null; censored: boolean }

export class Walk {
  readonly data: FieldClassData;
  readonly G: ClassGroup;
  readonly D: number;
  /** Per ideal (in norm order): its class index. */
  readonly idealClass: Int32Array;
  readonly gridNorm: Float64Array;
  readonly gridCount: Int32Array;
  /** Per grid point: [Cl_K : ⟨P_B⟩] and [Cl_K : H2]. */
  readonly genIndex: Float64Array;
  readonly h2Index: Float64Array;
  private hist: Float64Array;
  private histCount = 0;
  dftCount = 0;

  constructor(data: FieldClassData) {
    this.data = data;
    this.G = new ClassGroup(data.cyc);
    this.D = -data.d;
    if (data.split.length !== data.logs.length) throw new Error("split primes and logs differ in length");
    const events: { norm: number; classes: number[] }[] = [];
    data.split.forEach((p, i) => {
      if (p > data.bMax) return;
      const v = data.logs[i];
      if (v.length !== this.G.r) throw new Error(`log of ${p} has ${v.length} coordinates, Cl_K has ${this.G.r}`);
      events.push({ norm: p, classes: [this.G.index(v), this.G.index(v.map((x) => -x))] });
    });
    for (const p of data.inert) if (p * p <= data.bMax) events.push({ norm: p * p, classes: [0] });
    events.sort((a, b) => a.norm - b.norm);
    for (let i = 1; i < events.length; i++) if (events[i].norm === events[i - 1].norm) throw new Error("two primes with one norm");
    const nIdeals = events.reduce((a, e) => a + e.classes.length, 0);
    this.idealClass = new Int32Array(nIdeals);
    this.gridNorm = new Float64Array(events.length);
    this.gridCount = new Int32Array(events.length);
    this.genIndex = new Float64Array(events.length);
    this.h2Index = new Float64Array(events.length);
    const gen = new SubgroupTracker(data.cyc);
    const h2 = new SubgroupTracker(data.cyc);
    let c = 0;
    let first: number[] | null = null;
    let genDone = this.G.h === 1;
    let h2Done = this.G.h === 1;
    events.forEach((e, g) => {
      for (const k of e.classes) {
        this.idealClass[c++] = k;
        const v = this.G.coords(k);
        if (!genDone) gen.add(v);
        if (!h2Done) {
          if (first === null) { first = v; h2.add(v.map((x) => 2 * x)); } else h2.add(v.map((x, j) => x - first![j]));
        }
      }
      this.gridNorm[g] = e.norm;
      this.gridCount[g] = c;
      const gi = genDone ? BO : gen.index();
      const hi = h2Done ? BO : h2.index();
      if (gi === BO) genDone = true;
      if (hi === BO) h2Done = true;
      this.genIndex[g] = Number(gi);
      this.h2Index[g] = Number(hi);
    });
    this.hist = new Float64Array(this.G.h);
  }

  /** The grid point of B (the last with norm ≤ B), or −1. */
  gridOf(B: number): number {
    let lo = 0;
    let hi = this.gridNorm.length - 1;
    if (hi < 0 || this.gridNorm[0] > B) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.gridNorm[mid] <= B) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /** Histogram of the first c ideals. */
  histogram(c: number): Float64Array {
    if (c < this.histCount) { this.hist.fill(0); this.histCount = 0; }
    for (let i = this.histCount; i < c; i++) this.hist[this.idealClass[i]] += 1;
    this.histCount = c;
    return this.hist;
  }

  /** λ_χ for every χ (index k ↔ χ_k) with P = the first c ideals. */
  spectrum(c: number): { lambda: Float64Array; maxImag: number } {
    const h = this.G.h;
    const re = new Float64Array(this.histogram(c));
    const im = new Float64Array(h);
    dftGroup(re, im, this.G.cyc.length ? this.G.cyc : [1], 1);
    this.dftCount++;
    let maxImag = 0;
    for (let k = 0; k < h; k++) {
      re[k] /= c;
      const a = Math.abs(im[k] / c);
      if (a > maxImag) maxImag = a;
    }
    return { lambda: re, maxImag };
  }

  /** Literal λ* = max_{χ≠1}|λ_χ| and its first maximiser. */
  static lambdaStar(lambda: Float64Array): { value: number; index: number } {
    let v = -1;
    let idx = -1;
    for (let k = 1; k < lambda.length; k++) { const a = Math.abs(lambda[k]); if (a > v) { v = a; idx = k; } }
    return { value: idx < 0 ? 0 : v, index: idx };
  }

  /** The state of the chain at grid point g: generation, parity, and the exact χ0 when parity holds. */
  chainState(g: number, lambda: Float64Array): { generated: boolean; parity: boolean; parityIndex: number | null; genIndex: number; h2Index: number } {
    const generated = this.genIndex[g] === 1;
    const parity = generated && this.h2Index[g] === 2;
    let parityIndex: number | null = null;
    if (parity) {
      let m = Infinity;
      for (let k = 1; k < lambda.length; k++) if (lambda[k] < m) { m = lambda[k]; parityIndex = k; }
      // Exact verification: χ0(𝔭) = −1 for every ideal of P_B (phase exactly 1/2).
      const k0 = this.G.coords(parityIndex!);
      const L = this.G.cyc[0];
      for (let i = 0; i < this.gridCount[g]; i++) {
        if (2 * this.G.phaseNumerator(k0, this.G.coords(this.idealClass[i])) !== L) throw new Error("parity character fails on an ideal");
      }
    }
    return { generated, parity, parityIndex, genIndex: this.genIndex[g], h2Index: this.h2Index[g] };
  }

  /** TV_N over the effective spectrum (U excluded). */
  tv(lambda: Float64Array, N: number, exclude: readonly number[]): number {
    const h = this.G.h;
    const re = new Float64Array(h);
    const im = new Float64Array(h);
    for (let k = 1; k < h; k++) re[k] = Math.pow(lambda[k], N);
    for (const k of exclude) re[k] = 0;
    re[0] = 0;
    dftGroup(re, im, this.G.cyc.length ? this.G.cyc : [1], -1);
    this.dftCount++;
    let s = 0;
    for (let x = 0; x < h; x++) s += Math.hypot(re[x], im[x]);
    return s / (2 * h);
  }

  nStar(lambda: Float64Array, eps: number, exclude: readonly number[], step: 1 | 2): NStarResult {
    let evaluations = 0;
    const tvAt = (N: number) => { evaluations++; return this.tv(lambda, N, exclude); };
    let hi: number = step;
    let tvHi = tvAt(hi);
    let lo = 0;
    while (tvHi > eps) {
      lo = hi;
      hi *= 2;
      if (hi > N_CAP) return { nStar: null, evaluations, tvAtNStar: null, censored: true };
      tvHi = tvAt(hi);
    }
    // Invariant: TV(lo) > eps (or lo = 0), TV(hi) ≤ eps; both multiples of step.
    while (hi - lo > step) {
      const mid = lo + step * Math.floor((hi - lo) / (2 * step));
      const t = tvAt(mid);
      if (t <= eps) { hi = mid; tvHi = t; } else lo = mid;
    }
    return { nStar: hi, evaluations, tvAtNStar: tvHi, censored: false };
  }

  static bracket(lambda: Float64Array, eps: number, exclude: readonly number[], step: 1 | 2): { nLow: number | null; nUp: number | null; lambdaEff: number } {
    const ex = new Set(exclude);
    let lam = 0;
    for (let k = 1; k < lambda.length; k++) if (!ex.has(k)) lam = Math.max(lam, Math.abs(lambda[k]));
    let nLow: number | null;
    if (lam === 0) nLow = step;
    else if (lam >= 1) nLow = null;
    else nLow = Math.max(step, Math.ceil(Math.log(1 / (2 * eps)) / Math.log(1 / lam)));
    if (nLow !== null && step === 2 && nLow % 2) nLow++;
    const l2 = (N: number) => { let s = 0; for (let k = 1; k < lambda.length; k++) if (!ex.has(k)) s += Math.pow(lambda[k] * lambda[k], N); return 0.5 * Math.sqrt(s); };
    let nUp: number | null = null;
    if (lam < 1) {
      let hi: number = step;
      let lo = 0;
      while (l2(hi) > eps) { lo = hi; hi *= 2; if (hi > N_CAP) { hi = -1; break; } }
      if (hi > 0) {
        while (hi - lo > step) { const mid = lo + step * Math.floor((hi - lo) / (2 * step)); if (l2(mid) <= eps) hi = mid; else lo = mid; }
        nUp = hi;
      }
    }
    return { nLow, nUp, lambdaEff: lam };
  }

  /**
   * B*_mix(δ): least fine-grid norm with λ*(B) ≤ δ (+LAMBDA_TOL), searching from grid point `from`. null when no grid
   * point ≤ bMax qualifies (censored).
   */
  bMix(delta: number, from = 0): { bMix: number | null; grid: number | null; fullDfts: number; windowPoints: number } {
    const nGrid = this.gridNorm.length;
    const h = this.G.h;
    let fullDfts = 0;
    let windowPoints = 0;
    if (h === 1) return { bMix: nGrid ? this.gridNorm[from] : null, grid: nGrid ? from : null, fullDfts, windowPoints };
    let g = from;
    const L = this.G.cyc[0];
    const coordsCache = new Map<number, number[]>();
    const coordsOf = (k: number) => { let c = coordsCache.get(k); if (!c) { c = this.G.coords(k); coordsCache.set(k, c); } return c; };
    while (g < nGrid) {
      const c = this.gridCount[g];
      const { lambda } = this.spectrum(c);
      fullDfts++;
      const lam = Walk.lambdaStar(lambda).value;
      if (lam <= delta + LAMBDA_TOL) return { bMix: this.gridNorm[g], grid: g, fullDfts, windowPoints };
      const jSafe = Math.floor((c * (lam - delta - LAMBDA_TOL)) / (1 + delta) - 1e-9);
      if (jSafe >= 1) {
        let gg = g;
        while (gg + 1 < nGrid && this.gridCount[gg + 1] <= c + jSafe) gg++;
        if (gg > g) { g = gg + 1; continue; }
      }
      // Window mode: only characters with |λ| > ℓ can still exceed δ within W more ideals.
      const W = Math.max(2, Math.min(4096, Math.floor(c * 0.05)));
      const ell = (delta * (c + W) - W) / c;
      if (ell <= 0) { g++; continue; }
      const H: number[] = [];
      for (let k = 1; k < h; k++) if (Math.abs(lambda[k]) > ell) H.push(k);
      if (H.length > Math.max(64, h / 4)) { g++; continue; }
      const S = H.map((k) => lambda[k] * c);
      const Kc = H.map((k) => coordsOf(k));
      let added = c;
      let gg = g + 1;
      for (; gg < nGrid && this.gridCount[gg] <= c + W; gg++) {
        for (let i = added; i < this.gridCount[gg]; i++) {
          const x = coordsOf(this.idealClass[i]);
          for (let t = 0; t < H.length; t++) S[t] += Math.cos((2 * Math.PI * this.G.phaseNumerator(Kc[t], x)) / L);
        }
        added = this.gridCount[gg];
        windowPoints++;
        let m = 0;
        for (let t = 0; t < H.length; t++) m = Math.max(m, Math.abs(S[t]) / added);
        if (m <= delta + LAMBDA_TOL) return { bMix: this.gridNorm[gg], grid: gg, fullDfts, windowPoints };
      }
      g = gg;
    }
    return { bMix: null, grid: null, fullDfts, windowPoints };
  }

  /** B*_gen: the least norm at which P_B generates Cl_K (null if never within bMax). */
  bGen(): number | null {
    if (this.G.h === 1) return this.gridNorm.length ? this.gridNorm[0] : null;
    for (let g = 0; g < this.gridNorm.length; g++) if (this.genIndex[g] === 1) return this.gridNorm[g];
    return null;
  }

  /** Character classes modulo conjugation: representative = min(k, −k), k ≠ 0. */
  conjugationClasses(): number[] {
    const reps: number[] = [];
    for (let k = 1; k < this.G.h; k++) if (k <= this.G.negIndex(k)) reps.push(k);
    return reps;
  }
}
