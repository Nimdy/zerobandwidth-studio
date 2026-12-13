/**
 * H-CRYPTO-2 / H-ZK-3′: the frozen hypotheses of preregistration §3 evaluated on the measured panel (protocol choices
 * PC-10, PC-11, PC-12). The same rules are re-implemented independently in scripts/riemann/research/classwalk_check.py
 * from the exported table (`table()`), and the build compares the verdicts.
 */
import type { FieldRecord } from "./field.ts";
import { CW_PROTOCOL } from "./protocol.ts";

export interface PanelField { slot: string; bin: number; role: "worst" | "seeded"; record: FieldRecord }

export interface TableRow {
  slot: string; bin: number; role: string; d: number; D: number; h: number;
  B: number; P: number; lambdaStar: number; cStar: number; nStarQuarter: number | null; nHeur: number; bMixHalf: number | null;
  bottleneck: number[];
}

export function table(fields: readonly PanelField[]): TableRow[] {
  return fields.flatMap((f) => f.record.cells.map((c) => ({
    slot: f.slot, bin: f.bin, role: f.role, d: f.record.d, D: f.record.D, h: f.record.h,
    B: c.B, P: c.P, lambdaStar: c.lambdaStar, cStar: c.cStar, nStarQuarter: c.nStar["1/4"], nHeur: c.nHeur,
    bMixHalf: f.record.bMix["0.5"].bMix, bottleneck: c.bottleneck.k,
  })));
}

export function verdictA(rows: readonly TableRow[], certified: number) {
  const H = CW_PROTOCOL.hypotheses.a;
  const cells = rows.filter((r) => r.B >= H.minB);
  let worst: TableRow | null = null;
  for (const r of cells) if (!worst || r.cStar > worst.cStar) worst = r;
  const over = cells.filter((r) => r.cStar > H.threshold);
  const verdict = certified < CW_PROTOCOL.panel.minCertified ? "uninformative" : over.length === 0 ? "positive" : "negative";
  return { verdict, cells: cells.length, cellsOver1: over.length, maxCStar: worst?.cStar ?? null, worst };
}

export function verdictB(rows: readonly TableRow[], certified: number) {
  const H = CW_PROTOCOL.hypotheses.b;
  const cells = rows.filter((r) => r.bMixHalf !== null && r.B >= r.bMixHalf && r.nStarQuarter !== null);
  const ratios = cells.map((r) => r.nStarQuarter! / r.nHeur);
  const le2 = ratios.filter((x) => x <= H.ratioPositive).length;
  const gt4 = ratios.filter((x) => x > H.ratioNegative).length;
  const shareLe2 = cells.length ? le2 / cells.length : null;
  const shareGt4 = cells.length ? gt4 / cells.length : null;
  let verdict: string;
  if (certified < CW_PROTOCOL.panel.minCertified || cells.length < H.minCells) verdict = "uninformative";
  else if (shareLe2! >= H.positiveShare) verdict = "positive";
  else if (shareGt4! >= H.negativeShare) verdict = "negative";
  else verdict = "neither";
  const hist: Record<string, number> = {};
  for (const x of ratios) { const k = x.toFixed(3); hist[k] = (hist[k] ?? 0) + 1; }
  return { verdict, cells: cells.length, ratioLe2: le2, ratioGt4: gt4, shareLe2, shareGt4, ratioHistogram: hist, maxRatio: ratios.length ? Math.max(...ratios) : null };
}

/** H3′-d (PC-11): log-space least squares of B*_mix(1/2) on the bin worst cases, two one-parameter models. */
export function verdictD(rows: readonly TableRow[]) {
  const byField = new Map<string, TableRow>();
  for (const r of rows) if (r.role === "worst" && !byField.has(r.slot)) byField.set(r.slot, r);
  const pts = [...byField.values()].sort((a, b) => a.D - b.D);
  const used = pts.filter((p) => p.bMixHalf !== null);
  const n = used.length;
  const fit = (f: (D: number) => number) => {
    const res = used.map((p) => Math.log(p.bMixHalf!) - Math.log(f(p.D)));
    const logc = res.reduce((a, b) => a + b, 0) / n;
    const rss = res.reduce((a, b) => a + (b - logc) ** 2, 0);
    return { c: Math.exp(logc), rss };
  };
  if (n < 2) return { verdict: "uninformative", points: n, censored: pts.length - n, likelihoodRatio: null, logLogFit: null, log2Fit: null };
  const m1 = fit((D) => Math.log(D) * Math.log(Math.log(D)));
  const m2 = fit((D) => Math.log(D) ** 2);
  const lr = m1.rss === 0 ? Infinity : Math.pow(m2.rss / m1.rss, n / 2);
  return {
    verdict: lr >= CW_PROTOCOL.hypotheses.d.likelihoodRatio ? "positive" : "uninformative",
    points: n, censored: pts.length - n, likelihoodRatio: lr, logLogFit: m1, log2Fit: m2,
    data: used.map((p) => ({ slot: p.slot, D: p.D, bMixHalf: p.bMixHalf })),
  };
}

export const weightW = (g: number) => (1 - (g / CW_PROTOCOL.hypotheses.e.T) ** 2) ** 2;
export function aChi(zeros: readonly number[]): number {
  let s = 0;
  for (const g of zeros) if (Math.abs(g) <= CW_PROTOCOL.hypotheses.e.T) s += weightW(g) / Math.hypot(0.5, g);
  return s;
}

/** H3′-e: zeros keyed by `${D}:${index}` → zero list, or null when not computable within budget. */
export function verdictE(fields: readonly PanelField[], zeros: ReadonlyMap<string, number[] | null>) {
  const H = CW_PROTOCOL.hypotheses.e;
  const cells: { d: number; B: number; computable: boolean; rank: number | null; setSize: number; bottleneck: number; aBottleneck: number | null; aMax: number | null }[] = [];
  for (const f of fields) for (const c of f.record.cells) {
    if (!c.h3e) continue;
    const A = new Map<number, number>();
    let computable = true;
    for (const s of c.h3e.set) {
      const z = zeros.get(`${f.record.D}:${s.index}`);
      if (!z) { computable = false; continue; }
      A.set(s.index, aChi(z));
    }
    let rank: number | null = null;
    let aB: number | null = null;
    if (computable) {
      aB = A.get(c.h3e.bottleneck)!;
      rank = 1 + [...A.values()].filter((a) => a > aB!).length;
    }
    cells.push({ d: f.record.d, B: c.B, computable, rank, setSize: c.h3e.set.length, bottleneck: c.h3e.bottleneck, aBottleneck: aB, aMax: A.size ? Math.max(...A.values()) : null });
  }
  const comp = cells.filter((c) => c.computable);
  const notComp = cells.length - comp.length;
  const inTop = comp.filter((c) => c.rank! <= H.topRank).length;
  const share = comp.length ? inTop / comp.length : null;
  let verdict: string;
  if (!cells.length || notComp / cells.length >= H.uninformativeShare) verdict = "uninformative";
  else if (share! >= H.positiveShare) verdict = "positive";
  else if (share! < H.negativeShare) verdict = "negative";
  else verdict = "neither";
  return { verdict, cells: cells.length, computable: comp.length, notComputable: notComp, bottleneckInTop3: inTop, share, note: "heuristic zeros (PARI lfun): explanatory, never verdict-deciding for the walk", perCell: cells };
}

export interface CheckerOutput {
  cells: { slot: string; B: number; P: number; lambdaStar: number; generated: boolean; parity: boolean; nStar?: Record<string, number | null> }[];
  verdicts: Record<"a" | "b" | "d", { verdict: string }>;
}

/**
 * The build/checker agreement (PC-15): every checker cell against the TypeScript cell (|Δλ*| ≤ 1e-9, |P|, chain state,
 * N* exact) and the three verdicts identical. A panel run REFUSES its verdicts unless `agree`.
 */
export function checkerAgreement(fields: readonly PanelField[], ts: Record<"a" | "b" | "d", { verdict: string }>, check: CheckerOutput) {
  const diffs: { where: string; ts: unknown; py: unknown }[] = [];
  const bySlot = new Map(fields.map((f) => [f.slot, f.record]));
  let maxLam = 0;
  for (const c of check.cells) {
    const rec = bySlot.get(c.slot);
    const cell = rec?.cells.find((x) => x.B === c.B);
    if (!cell) { diffs.push({ where: `${c.slot} B=${c.B}`, ts: "missing", py: c }); continue; }
    const dl = Math.abs(cell.lambdaStar - c.lambdaStar);
    maxLam = Math.max(maxLam, dl);
    if (!(dl <= CW_PROTOCOL.checker.lambdaTolerance)) diffs.push({ where: `${c.slot} B=${c.B} λ*`, ts: cell.lambdaStar, py: c.lambdaStar });
    if (cell.P !== c.P) diffs.push({ where: `${c.slot} B=${c.B} |P|`, ts: cell.P, py: c.P });
    if (cell.parity !== c.parity || cell.generated !== c.generated) diffs.push({ where: `${c.slot} B=${c.B} chain state`, ts: [cell.generated, cell.parity], py: [c.generated, c.parity] });
    if (c.nStar) for (const e of CW_PROTOCOL.epsilons) if (cell.nStar[e.id] !== c.nStar[e.id]) diffs.push({ where: `${c.slot} B=${c.B} N*(${e.id})`, ts: cell.nStar[e.id], py: c.nStar[e.id] });
  }
  for (const k of ["a", "b", "d"] as const) if (ts[k].verdict !== check.verdicts[k].verdict) diffs.push({ where: `H3′-${k} verdict`, ts: ts[k].verdict, py: check.verdicts[k].verdict });
  if (!check.cells.length) diffs.push({ where: "checker", ts: fields.length, py: "no cells compared" });
  return {
    agree: diffs.length === 0, comparedCells: check.cells.length, nStarCells: check.cells.filter((c) => c.nStar).length,
    maxAbsLambdaDiff: maxLam, tolerance: CW_PROTOCOL.checker.lambdaTolerance, differences: diffs,
  };
}

/** H3′-c (descriptive). */
export function describeC(fields: readonly PanelField[]) {
  return fields.map((f) => {
    const r = f.record;
    const bm = r.bMix["0.5"].bMix;
    return {
      slot: f.slot, d: r.d, h: r.h, bGen: r.bGen, bMixHalf: bm, bMixQuarter: r.bMix["0.25"].bMix, twelveLog2: r.twelveLog2,
      bMixOver12Log2: bm === null ? null : bm / r.twelveLog2, bMixOverBGen: bm === null || r.bGen === null ? null : bm / r.bGen,
      nThm: r.nThm,
      cells: r.cells.map((c) => ({ B: c.B, nStar: c.nStar, nThmOverNStarQuarter: c.nStar["1/4"] ? r.nThm.corollary34 / c.nStar["1/4"]! : null, nThmK1OverNStarQuarter: c.nStar["1/4"] ? r.nThm.kOne / c.nStar["1/4"]! : null, lossBpowNover2: c.nStar["1/4"] === null ? null : Math.pow(c.B, c.nStar["1/4"]! / 2) })),
    };
  });
}
