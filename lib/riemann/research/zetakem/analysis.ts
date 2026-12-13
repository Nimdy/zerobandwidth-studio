/**
 * H-CRYPTO-2 / H-ZK-1: THE FROZEN ANALYSIS, TypeScript implementation (the provider side).
 *
 * This module implements, line for line, the shared specification in the docstring of
 * scripts/riemann/research/hzk_analysis_check.py (preregistration v1 §5 as amended by v2 §D). The Python file is the
 * INDEPENDENT checker; the verdict requires both to agree to 1e-6 on every AUC and interval endpoint
 * (tests/riemann-zetakem-analysis-agreement.test.mjs runs both on the same dataset on the Spark).
 *
 *  - PRNG: splitmix64 seeded with analysis.seed (an unsigned 64-bit DECIMAL, used as the state directly — not the
 *    FNV-hashed string seed of the instance generator); index(k) = next() % k.
 *  - Standardise by the development mean and POPULATION standard deviation; a zero-deviation column is dropped
 *    from that model and listed.
 *  - Logistic regression: unpenalised intercept, L2 penalty (λ/2)·‖w‖² on the weights, minimising the SUM of log
 *    losses; Newton from zero until max|step| < 1e-12 or 100 iterations; Gaussian elimination with partial pivoting.
 *  - AUC: Mann–Whitney with average ranks for ties (undefined when a class is empty). Log loss clipped at 1e-15.
 *  - Cluster bootstrap over held-out FIELDS (sorted by fieldId), R resamples, R·k draws even when a resample is
 *    skipped; percentile interval lo = v[floor(0.025(n−1))], hi = v[ceil(0.975(n−1))].
 *  - Conditional permutation null (tier 2): strata (is_cyclotomic, has_proper_subfield, splitClass), visited in
 *    sorted key order, development before held-out, Fisher–Yates; 95th percentile sorted[ceil(0.95(P−1))].
 *  - ONE stream for the whole dataset: per comparison, tier-1 bootstrap, tier-2 bootstrap, then the permutations.
 *  - Only errorModel == "compliant" instances enter (v2 §B).
 *
 * Floating point: the sums the checker writes with Python's sum() use CPython 3.12's algorithm (pySum below), every
 * other accumulation is left to right as in the checker. One difference cannot be removed: V8's Math.exp and glibc's
 * exp may differ in the last bit. It matters only in a DEGENERATE fit, where a weight is mathematically zero and its
 * ulp-level noise then decides between two otherwise tied scores (found by the agreement test's first fixture: an
 * AUC moved by 0.5/(n₊n₋)). The build therefore runs the checker on every dataset and reports any disagreement
 * above 1e-6 as such; it never resolves it silently.
 */

export const HZK_DATASET_SCHEMA = "riemann-hzk-dataset/v1";
export const HZK_ANALYSIS_SCHEMA = "riemann-hzk-analysis/v1";

export type HzkStudy = "1N" | "1R" | "1M";
export type HzkSplit = "development" | "heldout";

export interface HzkInstance {
  study: HzkStudy;
  split: HzkSplit;
  family: string;
  fieldId: string;
  errorModel: string;
  splitClass: string;
  features: Record<string, number>;
  labels: Record<string, number>;
  [extra: string]: unknown;
}

export interface InformativenessRule { minFieldsWithBoth: number; minMinorityFraction: number }
export const UNINFORMATIVE_VERDICT = "uninformative at the tested parameter scale";
export const UNINFORMATIVE_NOTE = "neither evidence of security nor a negative predictive result";

export interface HzkDataset {
  schema?: string;
  analysis: { seed: string; lambda: number; bootstrap: number; permutations: number; comparisons: [string, string][]; informativeness?: InformativenessRule };
  featureSets: { B: Record<string, string[]>; Bplus: Record<string, string[]>; Z: Record<string, string[]> };
  instances: HzkInstance[];
  [extra: string]: unknown;
}

const MASK = (BigInt(1) << BigInt(64)) - BigInt(1);

/** splitmix64 exactly as the checker: the state IS the seed (no hashing). */
export class AnalysisRng {
  private state: bigint;
  constructor(seed: bigint) { this.state = seed & MASK; }
  next(): bigint {
    this.state = (this.state + BigInt("0x9E3779B97F4A7C15")) & MASK;
    let z = this.state;
    z = ((z ^ (z >> BigInt(30))) * BigInt("0xBF58476D1CE4E5B9")) & MASK;
    z = ((z ^ (z >> BigInt(27))) * BigInt("0x94D049BB133111EB")) & MASK;
    return z ^ (z >> BigInt(31));
  }
  index(k: number): number { return Number(this.next() % BigInt(k)); }
}

/**
 * CPython 3.12's builtin sum() bit for bit, because the checker uses sum() and AUC ties are exact comparisons: a
 * one-ulp difference between two mathematically equal scores would move an AUC by 0.5/(n₊n₋). Items that the JSON
 * dataset carries as integers (`isInt`) take CPython's exact integer path until the first float; from then on floats
 * use Neumaier's compensated summation and integers are added uncompensated (verified on the Spark's Python 3.12.3:
 * sum([1e16, 1.0, 1, -1e16]) == 1.0).
 */
export function pySum(xs: readonly number[], isInt: (i: number) => boolean = () => false): number {
  const n = xs.length;
  let i = 0;
  let acc = 0;
  while (i < n && isInt(i)) { acc += xs[i]; i++; }
  if (i === n) return acc;
  let f = acc + xs[i];
  i++;
  let c = 0;
  for (; i < n; i++) {
    const x = xs[i];
    if (isInt(i)) { f += x; continue; }
    const t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x;
    else c += (x - t) + f;
    f = t;
  }
  if (c !== 0 && Number.isFinite(c)) f += c;
  return f;
}

export function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    if (Math.abs(m[piv][col]) < 1e-300) throw new Error("singular system");
    const tmp = m[col]; m[col] = m[piv]; m[piv] = tmp;
    for (let r = col + 1; r < n; r++) {
      const f = m[r][col] / m[col][col];
      if (f !== 0) for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    const terms: number[] = [];
    for (let c = r + 1; c < n; c++) terms.push(m[r][c] * x[c]);
    x[r] = (m[r][n] - pySum(terms)) / m[r][r];
  }
  return x;
}

export function sigmoid(t: number): number {
  if (t >= 0) return 1 / (1 + Math.exp(-t));
  const e = Math.exp(t);
  return e / (1 + e);
}

/** rows: standardised vectors (no intercept). Returns [intercept, weights, iterations]. */
/** `init` (a warm start) is used only by the power study's permutation refits (the objective is strictly convex, so
 *  Newton reaches the same optimum); the frozen analysis always starts from zero, as the checker does. */
export function fitLogistic(rows: number[][], ys: number[], lambda: number, init?: number[]): { intercept: number; weights: number[]; iterations: number } {
  const d = rows.length ? rows[0].length : 0;
  let beta = init && init.length === d + 1 ? [...init] : new Array<number>(d + 1).fill(0);
  for (let it = 1; it <= 100; it++) {
    const grad = new Array<number>(d + 1).fill(0);
    const hess = Array.from({ length: d + 1 }, () => new Array<number>(d + 1).fill(0));
    const xi = new Array<number>(d + 1);
    const prods = new Array<number>(d + 1);
    for (let r = 0; r < rows.length; r++) {
      xi[0] = 1;
      for (let j = 0; j < d; j++) xi[j + 1] = rows[r][j];
      for (let j = 0; j <= d; j++) prods[j] = beta[j] * xi[j];
      const p = sigmoid(pySum(prods));
      const w = p * (1 - p);
      const res = p - ys[r];
      for (let i = 0; i <= d; i++) {
        grad[i] += res * xi[i];
        const wi = w * xi[i];
        const hi = hess[i];
        for (let j = 0; j <= d; j++) hi[j] += wi * xi[j];
      }
    }
    for (let i = 1; i <= d; i++) { grad[i] += lambda * beta[i]; hess[i][i] += lambda; }
    const step = solveLinear(hess, grad);
    beta = beta.map((b, i) => b - step[i]);
    let mx = 0;
    for (const s of step) mx = Math.max(mx, Math.abs(s));
    if (mx < 1e-12) return { intercept: beta[0], weights: beta.slice(1), iterations: it };
  }
  return { intercept: beta[0], weights: beta.slice(1), iterations: 100 };
}

/** Mann–Whitney AUC with average ranks for ties; null when a class is empty. */
export function auc(scores: number[], ys: number[]): number | null {
  let nPos = 0;
  let nNeg = 0;
  for (const y of ys) { if (y === 1) nPos++; else nNeg++; }
  if (!nPos || !nNeg) return null;
  const idx = scores.map((_, i) => i);
  // Sort by (score, label) as the checker's sorted(zip(scores, ys)); only the score order matters for rank sums.
  idx.sort((a, b) => (scores[a] - scores[b]) || (ys[a] - ys[b]));
  let rankSumPos = 0;
  const n = idx.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && scores[idx[j + 1]] === scores[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (ys[idx[k]] === 1) rankSumPos += avg;
    i = j + 1;
  }
  return (rankSumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

export function logLoss(probs: number[], ys: number[]): number | null {
  if (!ys.length) return null;
  let total = 0;
  for (let i = 0; i < ys.length; i++) {
    const p = Math.min(Math.max(probs[i], 1e-15), 1 - 1e-15);
    total += -(ys[i] * Math.log(p) + (1 - ys[i]) * Math.log(1 - p));
  }
  return total / ys.length;
}

export class AnalysisModel {
  readonly cols: { name: string; mean: number; sd: number }[] = [];
  readonly dropped: string[] = [];
  readonly intercept: number;
  readonly weights: number[];
  readonly iterations: number;
  constructor(dev: readonly { features: Record<string, number>; labels: Record<string, number> }[], features: readonly string[], label: string, lambda: number, init?: number[]) {
    for (const f of features) {
      const vals = dev.map((i) => i.features[f]);
      const mean = pySum(vals, (k) => Number.isInteger(vals[k])) / vals.length;
      const sd = Math.sqrt(pySum(vals.map((v) => (v - mean) * (v - mean))) / vals.length);
      if (sd === 0) this.dropped.push(f);
      else this.cols.push({ name: f, mean, sd });
    }
    const rows = dev.map((i) => this.vector(i.features));
    const ys = dev.map((i) => i.labels[label]);
    const fit = fitLogistic(rows, ys, lambda, init);
    this.intercept = fit.intercept;
    this.weights = fit.weights;
    this.iterations = fit.iterations;
  }
  vector(src: Record<string, number>): number[] {
    return this.cols.map((c) => (src[c.name] - c.mean) / c.sd);
  }
  prob(src: Record<string, number>): number {
    const x = this.vector(src);
    return sigmoid(this.intercept + pySum(x.map((v, i) => this.weights[i] * v)));
  }
}

export function percentileInterval(values: number[]): [number, number] | null {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  if (!n) return null;
  return [v[Math.floor(0.025 * (n - 1))], v[Math.ceil(0.975 * (n - 1))]];
}

export interface TierResult { deltaAuc: number | null; deltaAucCi: [number, number] | null; deltaLogLossCi: [number, number] | null; skipped: number; conditionalNull95?: number | null }

export interface InformativenessResult {
  bins: Record<string, { fieldsWithBoth: number; minorityFraction: number; instances: number; kept: boolean }>;
  keptBins: number[];
  pooled: { fieldsWithBoth: number; minorityFraction: number; instances: number };
  analysable: boolean;
}

function bothAndMinority(rows: readonly HzkInstance[], label: string): { fieldsWithBoth: number; minorityFraction: number; instances: number } {
  const seen = new Map<string, Set<number>>();
  for (const i of rows) { if (!seen.has(i.fieldId)) seen.set(i.fieldId, new Set()); seen.get(i.fieldId)!.add(i.labels[label]); }
  let both = 0;
  for (const v of seen.values()) if (v.size === 2) both++;
  let pos = 0;
  for (const i of rows) pos += i.labels[label];
  const n = rows.length;
  return { fieldsWithBoth: both, minorityFraction: n ? Math.min(pos, n - pos) / n : 0, instances: n };
}

/**
 * The informativeness rule (preregistration v3 amendment, owner 2026-12-02), on DEVELOPMENT instances only: a bin is
 * kept iff at least `minFieldsWithBoth` fields have both outcomes in it and the minority class is at least
 * `minMinorityFraction` of its instances; the kept bins pooled must pass the same two tests. The checker implements
 * the same rule (scripts/riemann/research/hzk_analysis_check.py).
 */
export function informativeness(dev: readonly HzkInstance[], label: string, rule: InformativenessRule): InformativenessResult {
  const bins: InformativenessResult["bins"] = {};
  const kept: number[] = [];
  for (const b of [...new Set(dev.map((i) => Number(i.bin)))].sort((x, y) => x - y)) {
    const r = bothAndMinority(dev.filter((i) => Number(i.bin) === b), label);
    const ok = r.fieldsWithBoth >= rule.minFieldsWithBoth && r.minorityFraction >= rule.minMinorityFraction;
    bins[String(b)] = { ...r, kept: ok };
    if (ok) kept.push(b);
  }
  const pooled = bothAndMinority(dev.filter((i) => kept.includes(Number(i.bin))), label);
  return { bins, keptBins: kept, pooled, analysable: kept.length > 0 && pooled.fieldsWithBoth >= rule.minFieldsWithBoth && pooled.minorityFraction >= rule.minMinorityFraction };
}

export interface ComparisonResult {
  study: string;
  attack: string;
  development: number;
  heldout: number;
  status: "analysed" | "insufficient" | "uninformative";
  informativeness?: InformativenessResult;
  note?: string;
  auc?: Record<string, number | null>;
  logLoss?: Record<string, number | null>;
  dropped?: Record<string, string[]>;
  iterations?: Record<string, number>;
  tier1?: TierResult;
  tier2?: TierResult;
  perFamily?: Record<string, number | null>;
  tier2Verdict?: "added-value" | "no-added-value" | "inconclusive" | typeof UNINFORMATIVE_VERDICT;
}

type Inst = HzkInstance;
const MODEL_NAMES = ["B", "B+Z", "B+", "B++Z"] as const;

function compareKeys(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

/** The stratum key, ordered like the checker's tuple (int, int, str). */
function stratumKey(i: Inst): [number, number, string] {
  return [Math.trunc(Number(i.features.is_cyclotomic)), Math.trunc(Number(i.features.has_proper_subfield)), String(i.splitClass)];
}
function compareStrata(a: [number, number, string], b: [number, number, string]): number {
  return (a[0] - b[0]) || (a[1] - b[1]) || compareKeys(a[2], b[2]);
}

export function analyseComparison(study: string, label: string, dataset: HzkDataset, rng: AnalysisRng): ComparisonResult {
  const cfg = dataset.analysis;
  const lambda = cfg.lambda;
  const sets = dataset.featureSets;
  const insts = dataset.instances.filter((i) => i.study === study && i.errorModel === "compliant" && label in i.labels);
  let dev = insts.filter((i) => i.split === "development");
  let held = insts.filter((i) => i.split === "heldout");
  const out: ComparisonResult = { study, attack: label, development: dev.length, heldout: held.length, status: "insufficient" };
  const rule = cfg.informativeness;
  if (rule && dev.length) {
    const info = informativeness(dev, label, rule);
    out.informativeness = info;
    if (!info.analysable) {
      out.status = "uninformative";
      out.tier2Verdict = UNINFORMATIVE_VERDICT;
      out.note = UNINFORMATIVE_NOTE;
      return out;
    }
    dev = dev.filter((i) => info.keptBins.includes(Number(i.bin)));
    held = held.filter((i) => info.keptBins.includes(Number(i.bin)));
    out.development = dev.length;
    out.heldout = held.length;
  }
  if (!dev.length || !held.length || new Set(dev.map((i) => i.labels[label])).size < 2) return out;
  const B = sets.B[study];
  const Bp = sets.Bplus[study];
  const Z = sets.Z[study];
  const yh = held.map((i) => i.labels[label]);
  const featureLists: Record<string, string[]> = { B, "B+Z": [...B, ...Z], "B+": Bp, "B++Z": [...Bp, ...Z] };
  const models: Record<string, AnalysisModel> = {};
  for (const name of MODEL_NAMES) models[name] = new AnalysisModel(dev, featureLists[name], label, lambda);
  const probs: Record<string, number[]> = {};
  for (const name of MODEL_NAMES) probs[name] = held.map((i) => models[name].prob(i.features));
  out.auc = Object.fromEntries(MODEL_NAMES.map((n) => [n, auc(probs[n], yh)]));
  out.logLoss = Object.fromEntries(MODEL_NAMES.map((n) => [n, logLoss(probs[n], yh)]));
  out.dropped = Object.fromEntries(MODEL_NAMES.map((n) => [n, models[n].dropped]));
  out.iterations = Object.fromEntries(MODEL_NAMES.map((n) => [n, models[n].iterations]));

  const fields = [...new Set(held.map((i) => i.fieldId))].sort(compareKeys);
  const byField = new Map<string, number[]>(fields.map((f) => [f, [] as number[]]));
  held.forEach((i, k) => byField.get(i.fieldId)!.push(k));
  for (const [tier, base, full] of [["tier1", "B", "B+Z"], ["tier2", "B+", "B++Z"]] as const) {
    const dAuc: number[] = [];
    const dLl: number[] = [];
    let skipped = 0;
    for (let r = 0; r < cfg.bootstrap; r++) {
      const idx: number[] = [];
      for (let t = 0; t < fields.length; t++) idx.push(...byField.get(fields[rng.index(fields.length)])!);
      const ys = idx.map((k) => yh[k]);
      const pb = idx.map((k) => probs[base][k]);
      const pf = idx.map((k) => probs[full][k]);
      const a0 = auc(pb, ys);
      const a1 = auc(pf, ys);
      if (a0 === null || a1 === null) { skipped++; continue; }
      dAuc.push(a1 - a0);
      dLl.push((logLoss(pf, ys) as number) - (logLoss(pb, ys) as number));
    }
    const aF = out.auc[full];
    const aB = out.auc[base];
    out[tier] = {
      deltaAuc: aF !== null && aB !== null ? aF - aB : null,
      deltaAucCi: percentileInterval(dAuc),
      deltaLogLossCi: percentileInterval(dLl),
      skipped,
    };
  }

  // Conditional permutation null (tier 2 only).
  const nullStats: number[] = [];
  const baseAuc = out.auc["B+"];
  const BpZ = [...Bp, ...Z];
  for (let p = 0; p < cfg.permutations; p++) {
    const overrides: Record<string, number>[][] = [[], []];
    [dev, held].forEach((part, partIdx) => {
      const groups = new Map<string, { key: [number, number, string]; members: number[] }>();
      part.forEach((inst, k) => {
        const key = stratumKey(inst);
        const id = JSON.stringify(key);
        if (!groups.has(id)) groups.set(id, { key, members: [] });
        groups.get(id)!.members.push(k);
      });
      const ordered = [...groups.values()].sort((a, b) => compareStrata(a.key, b.key));
      for (const { members } of ordered) {
        const perm = [...members];
        for (let a = perm.length - 1; a > 0; a--) {
          const b = rng.index(a + 1);
          const t = perm[a]; perm[a] = perm[b]; perm[b] = t;
        }
        members.forEach((dst, i) => {
          const src = perm[i];
          const feats = { ...part[dst].features };
          for (const z of Z) feats[z] = part[src].features[z];
          overrides[partIdx][dst] = feats;
        });
      }
    });
    const devPerm = dev.map((i, k) => ({ features: overrides[0][k], labels: i.labels }));
    const m = new AnalysisModel(devPerm, BpZ, label, lambda);
    const pr = held.map((_, k) => m.prob(overrides[1][k]));
    const a = auc(pr, yh);
    if (a !== null && baseAuc !== null) nullStats.push(a - baseAuc);
  }
  nullStats.sort((a, b) => a - b);
  out.tier2!.conditionalNull95 = nullStats.length ? nullStats[Math.ceil(0.95 * (nullStats.length - 1))] : null;

  out.perFamily = {};
  for (const fam of [...new Set(held.map((i) => i.family))].sort(compareKeys)) {
    const k: number[] = [];
    held.forEach((i, n) => { if (i.family === fam) k.push(n); });
    const ys = k.map((n) => yh[n]);
    const a0 = auc(k.map((n) => probs["B+"][n]), ys);
    const a1 = auc(k.map((n) => probs["B++Z"][n]), ys);
    out.perFamily[fam] = a0 === null || a1 === null ? null : a1 - a0;
  }

  const t2 = out.tier2!;
  const ci = t2.deltaAucCi;
  const llci = t2.deltaLogLossCi;
  const famPos = Object.values(out.perFamily).filter((v) => v !== null && v > 0).length;
  const positive = Boolean(ci && llci && ci[0] > 0.02 && llci[1] < 0 && t2.conditionalNull95 !== null && t2.conditionalNull95 !== undefined
    && t2.deltaAuc !== null && t2.deltaAuc > t2.conditionalNull95 && famPos >= 2);
  const nullResult = Boolean(ci && -0.02 < ci[0] && ci[1] < 0.02);
  out.tier2Verdict = positive ? "added-value" : nullResult ? "no-added-value" : "inconclusive";
  out.status = "analysed";
  return out;
}

export function analyseDataset(dataset: HzkDataset): { schema: string; results: ComparisonResult[] } {
  const rng = new AnalysisRng(BigInt(dataset.analysis.seed));
  const results = dataset.analysis.comparisons.map(([study, label]) => analyseComparison(study, label, dataset, rng));
  return { schema: HZK_ANALYSIS_SCHEMA, results };
}
