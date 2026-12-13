/**
 * H-CRYPTO-2 / H-ZK-3′: ONE FIELD, end to end — the certified class data from GP (gp/classwalk-field.gp), then every
 * §2 quantity on the grid and the fine grid (walk.ts). Pure function of (d, protocol); the CLI runs one field per
 * child process.
 */
import { Stream } from "../zetakem/rng.ts";
import { cwGp, num } from "./pari.ts";
import { CW_PROTOCOL, CW_SEED } from "./protocol.ts";
import { Walk, type FieldClassData } from "./walk.ts";

export interface GpFieldResult {
  data: FieldClassData;
  h: number;
  certified: number;
  gens: string;
  bnfinitMs: number;
  certifyMs: number;
  logsMs: number;
  gpWallMs: number;
  conjugateOk: boolean;
  bGenGp: number | null;
}

export async function gpField(d: number, opts: { certify: boolean; bMax?: number; timeoutMs?: number }): Promise<GpFieldResult> {
  const bMax = opts.bMax ?? CW_PROTOCOL.bMax;
  const { value: v, elapsedMs } = await cwGp(["classwalk-field.gp"], `cwField(${d}, ${bMax}, ${CW_PROTOCOL.conjugateCheckMax}, ${opts.certify ? 1 : 0})`, {
    timeoutMs: opts.timeoutMs ?? CW_PROTOCOL.fieldBudgetMs,
  });
  if (v.schema !== "riemann-classwalk-field/v1") throw new Error("unexpected GP schema");
  const cyc = (v.cyc as unknown[]).map(num);
  const data: FieldClassData = {
    d: num(v.d),
    cyc,
    split: (v.split as number[]).map(num),
    logs: (v.logs as number[][]).map((x) => x.map(num)),
    inert: (v.inert as number[]).map(num),
    bMax,
  };
  if (data.d !== d) throw new Error("GP returned another field");
  const bg = num(v.bGenGp);
  return {
    data, h: num(v.h), certified: num(v.certified), gens: String(v.gens),
    bnfinitMs: num(v.bnfinitMs), certifyMs: num(v.certifyMs), logsMs: num(v.logsMs), gpWallMs: elapsedMs,
    conjugateOk: v.conjugateOk === true, bGenGp: bg === 0 ? null : bg,
  };
}

export interface CellRecord {
  B: number;
  P: number;
  lambdaStar: number;
  bottleneck: { index: number; k: number[]; lambda: number };
  maxImag: number;
  generated: boolean;
  parity: boolean;
  parityIndex: number | null;
  genIndex: number;
  lambdaStarEff: number | null;
  nStar: Record<string, number | null>;
  tvAtNStar: Record<string, number | null>;
  nLow: Record<string, number | null>;
  nUp: Record<string, number | null>;
  bracketOk: Record<string, boolean | null>;
  nHeur: number;
  cStar: number;
  /** H3′-e: the character classes of this cell (representatives), with |λ|. Only for |d| ≤ 10⁸. */
  h3e?: { bottleneck: number; set: { index: number; k: number[]; role: string[]; absLambda: number }[] };
  evaluations: number;
}

export interface FieldRecord {
  schema: "riemann-classwalk-fieldrecord/v1";
  d: number;
  D: number;
  h: number;
  cyc: number[];
  certified: number;
  gens: string;
  timing: { bnfinitMs: number; certifyMs: number; logsMs: number; gpWallMs: number; analysisMs: number; dfts: number };
  conjugateOk: boolean;
  bGen: number | null;
  bGenGp: number | null;
  bGenBach: number;
  c3: boolean;
  bMix: Record<string, { bMix: number | null; fullDfts: number; windowPoints: number }>;
  logD: number;
  twelveLog2: number;
  nThm: { corollary34: number; k: number; kOne: number };
  cells: CellRecord[];
  randomClasses?: number[];
}

export function nThm(h: number, D: number): { corollary34: number; k: number; kOne: number } {
  const n = CW_PROTOCOL.nThm.n;
  const eps = CW_PROTOCOL.nThm.epsilonL1;
  const k = Math.max(1, Math.floor(Math.log(D) / (2 * Math.log(n) ** 2)));
  const num_ = 0.5 * Math.log(h) + Math.log(1 / eps) + 1;
  return { corollary34: Math.ceil(num_ / (k * Math.log(n))), k, kOne: Math.ceil(num_ / Math.log(n)) };
}

export function cStar(lambdaStar: number, B: number, D: number): number {
  return (lambdaStar * Math.sqrt(B)) / (Math.log(B) * Math.log(B * B * D));
}

/** Every §2 quantity of one field from its class data. */
export function analyseField(gp: GpFieldResult, log: (s: string) => void = () => {}): FieldRecord {
  const t0 = Date.now();
  const w = new Walk(gp.data);
  const D = w.D;
  const P = CW_PROTOCOL;
  const withH3e = D <= P.hypotheses.e.maxAbsD && w.G.h > 1;
  const reps = withH3e ? w.conjugationClasses() : [];
  let randomClasses: number[] | undefined;
  if (withH3e) {
    const s = new Stream(`${CW_SEED}/H3e/${D}`);
    const want = Math.min(P.hypotheses.e.random, reps.length);
    const picked = new Set<number>();
    while (picked.size < want) {
      const k = 1 + s.below(w.G.h - 1);
      picked.add(Math.min(k, w.G.negIndex(k)));
    }
    randomClasses = [...picked];
  }
  const cells: CellRecord[] = [];
  for (const B of P.grid) {
    const g = w.gridOf(B);
    const c = w.gridCount[g];
    const before = w.dftCount;
    const { lambda, maxImag } = w.spectrum(c);
    const ls = Walk.lambdaStar(lambda);
    const st = w.chainState(g, lambda);
    const exclude = st.parityIndex !== null ? [st.parityIndex] : [];
    const step: 1 | 2 = st.parity ? 2 : 1;
    const cell: CellRecord = {
      B, P: c, lambdaStar: st.generated && !st.parity ? ls.value : 1,
      bottleneck: { index: ls.index, k: w.G.coords(ls.index), lambda: lambda[ls.index] },
      maxImag, generated: st.generated, parity: st.parity, parityIndex: st.parityIndex, genIndex: st.genIndex,
      lambdaStarEff: null, nStar: {}, tvAtNStar: {}, nLow: {}, nUp: {}, bracketOk: {},
      nHeur: Math.ceil(Math.log(w.G.h) / Math.log(c)), cStar: 0, evaluations: 0,
    };
    // Literal λ* is exactly 1 when not generating or under parity (PC-7); otherwise the FFT maximum.
    if (!st.generated || st.parity) cell.lambdaStar = 1;
    cell.cStar = cStar(cell.lambdaStar, B, D);
    for (const e of P.epsilons) {
      if (!st.generated) {
        cell.nStar[e.id] = null; cell.tvAtNStar[e.id] = null; cell.nLow[e.id] = null; cell.nUp[e.id] = null; cell.bracketOk[e.id] = null;
        continue;
      }
      const r = w.nStar(lambda, e.value, exclude, step);
      const br = Walk.bracket(lambda, e.value, exclude, step);
      cell.lambdaStarEff = br.lambdaEff;
      cell.nStar[e.id] = r.nStar; cell.tvAtNStar[e.id] = r.tvAtNStar; cell.nLow[e.id] = br.nLow; cell.nUp[e.id] = br.nUp;
      cell.bracketOk[e.id] = r.nStar === null || br.nLow === null || br.nUp === null ? null : br.nLow <= r.nStar && r.nStar <= br.nUp;
    }
    if (withH3e) {
      const ranked = reps.map((k) => ({ k, a: Math.abs(lambda[k]) }));
      const desc = [...ranked].sort((x, y) => y.a - x.a || x.k - y.k);
      const asc = [...ranked].sort((x, y) => x.a - y.a || x.k - y.k);
      const bottleneck = desc[0].k;
      const roles = new Map<number, Set<string>>();
      const tag = (k: number, r: string) => { if (!roles.has(k)) roles.set(k, new Set()); roles.get(k)!.add(r); };
      tag(bottleneck, "bottleneck");
      desc.slice(0, P.hypotheses.e.top).forEach((x) => tag(x.k, "top"));
      asc.slice(0, P.hypotheses.e.bottom).forEach((x) => tag(x.k, "bottom"));
      randomClasses!.forEach((k) => tag(k, "random"));
      cell.h3e = {
        bottleneck,
        set: [...roles.entries()].sort((x, y) => x[0] - y[0]).map(([k, r]) => ({ index: k, k: w.G.coords(k), role: [...r].sort(), absLambda: Math.abs(lambda[k]) })),
      };
    }
    cell.evaluations = w.dftCount - before;
    cells.push(cell);
    log(`d=${gp.data.d} B=${B} |P|=${c} λ*=${cell.lambdaStar.toFixed(6)} N*(1/4)=${cell.nStar["1/4"]} N*(2^-20)=${cell.nStar["2^-20"]} dfts=${cell.evaluations}`);
  }
  const bMix: FieldRecord["bMix"] = {};
  let from = 0;
  for (const delta of P.deltas) {
    const r = w.bMix(delta, from);
    bMix[String(delta)] = { bMix: r.bMix, fullDfts: r.fullDfts, windowPoints: r.windowPoints };
    if (r.grid !== null) from = r.grid; else from = w.gridNorm.length;
  }
  const bGen = w.bGen();
  const logD = Math.log(D);
  return {
    schema: "riemann-classwalk-fieldrecord/v1",
    d: gp.data.d, D, h: w.G.h, cyc: gp.data.cyc, certified: gp.certified, gens: gp.gens,
    timing: { bnfinitMs: gp.bnfinitMs, certifyMs: gp.certifyMs, logsMs: gp.logsMs, gpWallMs: gp.gpWallMs, analysisMs: Date.now() - t0, dfts: w.dftCount },
    conjugateOk: gp.conjugateOk,
    bGen, bGenGp: gp.bGenGp, bGenBach: 12 * logD * logD, c3: bGen !== null && bGen <= 12 * logD * logD && bGen === gp.bGenGp,
    bMix, logD, twelveLog2: 12 * logD * logD,
    nThm: nThm(w.G.h, D),
    cells,
    randomClasses,
  };
}
