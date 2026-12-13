/**
 * Preregistration v2 §D.1 and §D.5, on DEVELOPMENT data only (E-compliant, the primary analysis set):
 *  - the Spearman rank-correlation matrix of B⁺ ∪ Z (average ranks for ties);
 *  - variance-inflation factors VIF_j = 1/(1 − R²_j), R²_j of the OLS regression of feature j on all others with an
 *    intercept (a perfectly predicted or constant feature is reported as "aliased" / "constant", never dropped
 *    silently);
 *  - leave-one-family-out cross-validation of B⁺ versus B⁺ + Z inside development (a stability check that never
 *    decides; λ and the model are the frozen analysis's).
 */
import { AnalysisModel, auc, solveLinear, type HzkInstance } from "./analysis.ts";
import { FEATURE_SETS } from "./features.ts";
import { HZK_PROTOCOL, type Study } from "./protocol.ts";

function ranks(v: readonly number[]): number[] {
  const idx = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  const r = new Array<number>(v.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && v[idx[j + 1]] === v[idx[i]]) j++;
    for (let k = i; k <= j; k++) r[idx[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}

function pearson(a: readonly number[], b: readonly number[]): number | null {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  if (saa === 0 || sbb === 0) return null;
  return sab / Math.sqrt(saa * sbb);
}

export function spearmanMatrix(rows: readonly Record<string, number>[], names: readonly string[]): (number | null)[][] {
  const rk = names.map((f) => ranks(rows.map((r) => r[f])));
  return names.map((_, i) => names.map((__, j) => pearson(rk[i], rk[j])));
}

/** OLS R² of column j on the columns in `others` (standardised; intercept); null when the normal equations are singular. */
function rSquared(z: number[][], j: number, others: number[]): number | null {
  const n = z[j].length;
  const p = others.length + 1;
  const XtX = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const Xty = new Array<number>(p).fill(0);
  for (let r = 0; r < n; r++) {
    const x = [1, ...others.map((k) => z[k][r])];
    for (let a = 0; a < p; a++) { Xty[a] += x[a] * z[j][r]; for (let b = 0; b < p; b++) XtX[a][b] += x[a] * x[b]; }
  }
  let beta: number[];
  try { beta = solveLinear(XtX, Xty); } catch { return null; }
  let sse = 0;
  for (let r = 0; r < n; r++) {
    let pred = beta[0];
    for (let a = 0; a < others.length; a++) pred += beta[a + 1] * z[others[a]][r];
    sse += (z[j][r] - pred) ** 2;
  }
  return 1 - sse / n; // a standardised column has total sum of squares n
}

/**
 * VIFs with exact aliasing made explicit: features are visited in order; one that is (to 1e-9) a linear function of
 * the features already kept is reported as aliased (and with which features, by name) and left out, so the VIFs of
 * the kept features are finite and meaningful. A constant column is reported as such.
 */
export function vifs(rows: readonly Record<string, number>[], names: readonly string[]): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  const cols = names.map((f) => rows.map((r) => r[f]));
  const stat = cols.map((c) => { const m = c.reduce((s, x) => s + x, 0) / c.length; return { m, sd: Math.sqrt(c.reduce((s, x) => s + (x - m) ** 2, 0) / c.length) }; });
  const z = cols.map((c, i) => c.map((x) => (stat[i].sd > 0 ? (x - stat[i].m) / stat[i].sd : 0)));
  const kept: number[] = [];
  for (let j = 0; j < names.length; j++) {
    if (!(stat[j].sd > 0)) { out[names[j]] = "constant"; continue; }
    const r2 = kept.length ? rSquared(z, j, kept) : 0;
    if (r2 === null || r2 >= 1 - 1e-9) { out[names[j]] = `aliased (a linear function of earlier features: ${kept.map((k) => names[k]).join(", ")})`; continue; }
    kept.push(j);
  }
  for (const j of kept) {
    const r2 = rSquared(z, j, kept.filter((k) => k !== j));
    out[names[j]] = r2 === null ? "singular" : r2 >= 1 - 1e-12 ? "aliased" : 1 / (1 - r2);
  }
  return out;
}

export function lofo(dev: readonly HzkInstance[], study: Study, attack: string): Record<string, unknown> {
  const Bp = FEATURE_SETS.Bplus[study];
  const Z = FEATURE_SETS.Z[study];
  const fams = [...new Set(dev.map((i) => i.family))].sort();
  const out: Record<string, unknown> = {};
  for (const F of fams) {
    const train = dev.filter((i) => i.family !== F);
    const test = dev.filter((i) => i.family === F);
    const yt = test.map((i) => i.labels[attack]);
    if (new Set(train.map((i) => i.labels[attack])).size < 2) { out[F] = { status: "train-one-class" }; continue; }
    const m0 = new AnalysisModel(train, Bp, attack, HZK_PROTOCOL.analysis.lambda);
    const m1 = new AnalysisModel(train, [...Bp, ...Z], attack, HZK_PROTOCOL.analysis.lambda);
    const a0 = auc(test.map((i) => m0.prob(i.features)), yt);
    const a1 = auc(test.map((i) => m1.prob(i.features)), yt);
    out[F] = { n: test.length, positives: yt.filter((y) => y === 1).length, aucBplus: a0, aucBplusZ: a1, deltaAuc: a0 !== null && a1 !== null ? a1 - a0 : null };
  }
  return out;
}

export function correlationReport(instances: readonly HzkInstance[], study: Study, attacks: readonly string[]): Record<string, unknown> {
  const dev = instances.filter((i) => i.study === study && i.split === "development" && i.errorModel === "compliant");
  const names = [...new Set([...FEATURE_SETS.Bplus[study], ...FEATURE_SETS.Z[study]])];
  const rows = dev.map((i) => i.features);
  const rho = spearmanMatrix(rows, names);
  const strong: { a: string; b: string; rho: number }[] = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const r = rho[i][j];
    if (r !== null && Math.abs(r) >= 0.8) strong.push({ a: names[i], b: names[j], rho: r });
  }
  strong.sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho));
  return {
    study, instances: dev.length, fields: new Set(dev.map((i) => i.fieldId)).size, features: names,
    spearman: rho, strongPairs: strong, vif: vifs(rows, names),
    lofo: Object.fromEntries(attacks.map((a) => [a, dev.some((i) => a in i.labels) ? lofo(dev.filter((i) => a in i.labels), study, a) : null])),
    note: "Development data only. LOFO is a stability check and never decides (v2 §D.5).",
  };
}
