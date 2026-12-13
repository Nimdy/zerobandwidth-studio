/**
 * H-CRYPTO-2 / H-ZK-3′: the controls of preregistration §4 (the run is INVALID if any fails), on the development panel.
 *  - C-1 brute force: the explicit Markov-chain power (distribution vector times the walk matrix, N times) against the
 *    FFT TV_N, N ≤ 50, every grid B, |Δ| ≤ 1e-9; both the literal TV to uniform on Cl_K and, under parity, the
 *    even-step target.
 *  - C-2 independent characters: λ_χ of 20 seeded gchar characters summed in PARI (gp/classwalk-chars.gp) against the
 *    FFT value at the same character, |Δ| ≤ 1e-9 (real part) and |Im| ≤ 1e-9.
 *  - C-3 generation: B*_gen ≤ 12 log²|d| on every field, and the TypeScript B*_gen equal to GP's.
 *  - C-4 exact arithmetic: TV_N in exact rationals (BigInt convolution) against the floating TV_N, |Δ| ≤ 1e-12.
 *  - C-5 negative: |P_B| uniform random classes give λ* inside the 99 % Hoeffding/union envelope (PC-13).
 */
import { Stream } from "../zetakem/rng.ts";
import { dftGroup } from "./fft.ts";
import type { FieldRecord } from "./field.ts";
import { cwGp, num } from "./pari.ts";
import { CW_PROTOCOL, CW_SEED } from "./protocol.ts";
import { Walk, type FieldClassData } from "./walk.ts";
import { BO, BT, BZ } from "./group.ts";

export interface ControlResult { id: string; status: "VALID" | "INVALID"; summary: string; details: unknown }

function subTable(w: Walk): Int32Array {
  const h = w.G.h;
  const C = Array.from({ length: h }, (_, i) => w.G.coords(i));
  const t = new Int32Array(h * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) t[y * h + x] = w.G.index(C[y].map((v, j) => v - C[x][j]));
  return t;
}

export function runC1(fields: { data: FieldClassData }[]): ControlResult {
  const P = CW_PROTOCOL.controls.c1;
  const rows: unknown[] = [];
  let maxDiff = 0;
  let ok = true;
  for (const f of fields) {
    const w = new Walk(f.data);
    const h = w.G.h;
    const sub = subTable(w);
    const L = w.G.cyc[0];
    for (const B of CW_PROTOCOL.grid) {
      const g = w.gridOf(B);
      const c = w.gridCount[g];
      const hist = new Float64Array(w.histogram(c));
      const { lambda } = w.spectrum(c);
      const st = w.chainState(g, lambda);
      const support: number[] = [];
      for (let x = 0; x < h; x++) if (hist[x]) support.push(x);
      let dist = new Float64Array(h);
      dist[0] = 1;
      const chi0 = st.parityIndex !== null ? w.G.coords(st.parityIndex) : null;
      let cellMax = 0;
      for (let N = 1; N <= P.maxN; N++) {
        const next = new Float64Array(h);
        for (let y = 0; y < h; y++) {
          let s = 0;
          for (const x of support) s += hist[x] * dist[sub[y * h + x]];
          next[y] = s / c;
        }
        dist = next;
        let tvBrute = 0;
        for (let y = 0; y < h; y++) tvBrute += Math.abs(dist[y] - 1 / h);
        tvBrute /= 2;
        const tvFft = w.tv(lambda, N, []);
        cellMax = Math.max(cellMax, Math.abs(tvBrute - tvFft));
        if (chi0) {
          let tvB2 = 0;
          for (let y = 0; y < h; y++) {
            const sgn = w.G.phaseNumerator(chi0, w.G.coords(y)) === 0 ? 1 : -1;
            tvB2 += Math.abs(dist[y] - (1 + (N % 2 ? -sgn : sgn)) / h);
          }
          tvB2 /= 2;
          cellMax = Math.max(cellMax, Math.abs(tvB2 - w.tv(lambda, N, [st.parityIndex!])));
        }
      }
      void L;
      maxDiff = Math.max(maxDiff, cellMax);
      if (!(cellMax <= P.tolerance)) ok = false;
      rows.push({ d: f.data.d, h, B, P: c, parity: st.parity, generated: st.generated, maxAbsDiff: cellMax });
    }
  }
  return { id: "C-1", status: ok && fields.length === P.fields ? "VALID" : "INVALID", summary: `${fields.length} fields × ${CW_PROTOCOL.grid.length} B, N ≤ ${P.maxN}: max |TV_brute − TV_fft| = ${maxDiff.toExponential(3)} (tolerance ${P.tolerance})`, details: rows };
}

export async function runC2(fields: { data: FieldClassData }[]): Promise<ControlResult> {
  const P = CW_PROTOCOL.controls.c2;
  const rows: unknown[] = [];
  let maxDiff = 0;
  let ok = true;
  for (const f of fields) {
    const D = -f.data.d;
    const s = new Stream(`${CW_SEED}/C2/${D}`);
    const seeds = Array.from({ length: P.characters }, () => Array.from({ length: 6 }, () => s.below(1 << 30)));
    const { value } = await cwGp(["classwalk-chars.gp"], `cwGchar(${f.data.d}, ${JSON.stringify(seeds)}, ${JSON.stringify(P.bList)})`, { timeoutMs: 600_000 });
    const cycGp = (value.cyc as unknown[]).map(num);
    if (JSON.stringify(cycGp) !== JSON.stringify(f.data.cyc)) { ok = false; rows.push({ d: f.data.d, error: "cyc differs" }); continue; }
    const w = new Walk(f.data);
    const chars = value.chars as { k: unknown[]; re: unknown[]; im: unknown[]; count: unknown[] }[];
    let fieldMax = 0;
    P.bList.forEach((B, bi) => {
      const g = w.gridOf(B);
      const c = w.gridCount[g];
      const { lambda } = w.spectrum(c);
      for (const ch of chars) {
        const k = ch.k.map(num);
        const idx = w.G.index(k);
        if (num(ch.count[bi]) !== c) { ok = false; rows.push({ d: f.data.d, B, error: `ideal count ${num(ch.count[bi])} vs ${c}` }); }
        const dRe = Math.abs(num(ch.re[bi]) - lambda[idx]);
        const dIm = Math.abs(num(ch.im[bi]));
        fieldMax = Math.max(fieldMax, dRe, dIm);
      }
    });
    maxDiff = Math.max(maxDiff, fieldMax);
    if (!(fieldMax <= P.tolerance)) ok = false;
    rows.push({ d: f.data.d, h: w.G.h, gcCyc: value.gcCyc, characters: chars.length, distinctK: new Set(chars.map((c) => JSON.stringify(c.k))).size, inertMaxDeviation: num(value.inertMaxDeviation), maxAbsDiff: fieldMax });
  }
  return { id: "C-2", status: ok && fields.length === P.fields ? "VALID" : "INVALID", summary: `${fields.length} fields × ${P.characters} gchar characters × B ∈ {${P.bList.join(", ")}}: max |λ_gchar − λ_fft| = ${maxDiff.toExponential(3)} (tolerance ${P.tolerance})`, details: rows };
}

export function runC3(records: readonly FieldRecord[]): ControlResult {
  const bad = records.filter((r) => !r.c3);
  return {
    id: "C-3", status: bad.length === 0 && records.length > 0 ? "VALID" : "INVALID",
    summary: `${records.length - bad.length}/${records.length} fields with B*_gen ≤ 12 log²|d| and the TypeScript B*_gen equal to GP's`,
    details: records.map((r) => ({ d: r.d, h: r.h, bGen: r.bGen, bGenGp: r.bGenGp, bound: r.bGenBach, ratio: r.bGen === null ? null : r.bGen / r.bGenBach, ok: r.c3 })),
  };
}

/** Exact TV_N (as a float) by BigInt convolution: TV = Σ_y |h·num_N(y) − |P|^N| / (2h|P|^N). */
export function exactTv(w: Walk, c: number, maxN: number): number[] {
  const h = w.G.h;
  const sub = subTable(w);
  const hist = new Float64Array(w.histogram(c));
  const support: number[] = [];
  for (let x = 0; x < h; x++) if (hist[x]) support.push(x);
  const weights = support.map((x) => BigInt(hist[x]));
  let num_ = new Array<bigint>(h).fill(BZ);
  num_[0] = BO;
  let den = BO;
  const out: number[] = [];
  const H = BigInt(h);
  for (let N = 1; N <= maxN; N++) {
    const next = new Array<bigint>(h).fill(BZ);
    for (let y = 0; y < h; y++) {
      let s = BZ;
      for (let t = 0; t < support.length; t++) s += weights[t] * num_[sub[y * h + support[t]]];
      next[y] = s;
    }
    num_ = next;
    den *= BigInt(c);
    let tot = BZ;
    for (let y = 0; y < h; y++) { const v = H * num_[y] - den; tot += v < BZ ? -v : v; }
    const denom = BT * H * den;
    const SCALE = BigInt("1" + "0".repeat(30));
    out.push(Number((tot * SCALE) / denom) / 1e30);
  }
  return out;
}

export function runC4(fields: { data: FieldClassData }[]): ControlResult {
  const P = CW_PROTOCOL.controls.c4;
  const rows: unknown[] = [];
  let maxDiff = 0;
  let ok = true;
  for (const f of fields) {
    const w = new Walk(f.data);
    for (const B of P.bList) {
      const g = w.gridOf(B);
      const c = w.gridCount[g];
      const exact = exactTv(w, c, P.maxN);
      const { lambda } = w.spectrum(c);
      let cellMax = 0;
      exact.forEach((e, i) => { cellMax = Math.max(cellMax, Math.abs(e - w.tv(lambda, i + 1, []))); });
      maxDiff = Math.max(maxDiff, cellMax);
      if (!(cellMax <= P.tolerance)) ok = false;
      rows.push({ d: f.data.d, h: w.G.h, B, P: c, maxAbsDiff: cellMax, tvExactN1: exact[0], tvExactNmax: exact[exact.length - 1] });
    }
  }
  return { id: "C-4", status: ok && fields.length === P.fields ? "VALID" : "INVALID", summary: `${fields.length} fields × B ∈ {${P.bList.join(", ")}}, N ≤ ${P.maxN}: max |TV_exact − TV_float| = ${maxDiff.toExponential(3)} (tolerance ${P.tolerance})`, details: rows };
}

export function runC5(fields: { data: FieldClassData }[]): ControlResult {
  const rows: unknown[] = [];
  let ok = true;
  let worst = 0;
  for (const f of fields) {
    const w = new Walk(f.data);
    const h = w.G.h;
    if (h < 2) continue;
    for (const B of CW_PROTOCOL.grid) {
      const g = w.gridOf(B);
      const c = w.gridCount[g];
      const s = new Stream(`${CW_SEED}/C5/${-f.data.d}/${B}`);
      const re = new Float64Array(h);
      const im = new Float64Array(h);
      for (let i = 0; i < c; i++) re[s.below(h)] += 1;
      dftGroup(re, im, w.G.cyc, 1);
      let lam = 0;
      for (let k = 1; k < h; k++) lam = Math.max(lam, Math.hypot(re[k], im[k]) / c);
      const t = Math.sqrt((4 * Math.log((4 * (h - 1)) / CW_PROTOCOL.controls.c5.failureProbability)) / c);
      const { lambda } = w.spectrum(c);
      const real = Walk.lambdaStar(lambda).value;
      const baseline = Math.sqrt(Math.log(h) / c);
      if (!(lam <= t)) ok = false;
      worst = Math.max(worst, lam / t);
      rows.push({ d: f.data.d, h, B, P: c, lambdaShuffled: lam, envelope: t, baseline, lambdaReal: real, shuffledOverBaseline: lam / baseline, realOverBaseline: real / baseline });
    }
  }
  return { id: "C-5", status: ok && rows.length > 0 ? "VALID" : "INVALID", summary: `${rows.length} cells: max λ*_shuffled / envelope = ${worst.toFixed(3)} (≤ 1 required)`, details: rows };
}

export function controlsVerdict(results: readonly ControlResult[]): { status: "VALID" | "INVALID"; reasons: string[] } {
  const bad = results.filter((r) => r.status !== "VALID");
  return { status: bad.length ? "INVALID" : "VALID", reasons: bad.map((r) => `${r.id}: ${r.summary}`) };
}
