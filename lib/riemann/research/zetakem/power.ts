/**
 * THE POWER STUDY, v2 (owner requirements 2026-12-02): does the frozen Tier-2 test tell a genuinely negative result
 * from an underpowered experiment? DEVELOPMENT DATA ONLY; no held-out instance is generated or read. Only endpoints
 * the informativeness rule keeps are simulated, restricted to their kept bins.
 *
 * Independent units are FIELDS nested in FAMILIES (instances within a field, and fields within a family, are
 * correlated). Design:
 *  1. Leave-one-family-out: the pseudo-held-out fields are drawn from one development family (families with >= 3
 *     fields, cycled over simulations); the models train on the other development families.
 *  2. Base log-odds ℓ_i from the frozen B⁺ logistic model (λ = 1) fitted on the training families' REAL labels.
 *  3. Random-effects labels: y_i ~ Bernoulli(σ(ℓ_i + γ_f·z_f)), z_f ~ N(0, 1) per field (a field-level feature),
 *     γ_f = γ_family + c·τ_f·N(0, 1), γ_family = γ̄ + c·τ_F·N(0, 1). τ_F, τ_f: between-family and between-field
 *     standard deviations of ΔAUC(B⁺ + Z vs B⁺) estimated on development by the method of moments
 *     (varianceComponents); c = γ* ÷ 0.05 converts ΔAUC to the logit slope near the target. γ̄ = γ* (calibrated so the
 *     mean true ΔAUC is 0.05) for POWER and 0 for NULL RESOLUTION.
 *  4. Pseudo-held-out: F families × k fields per family (fields drawn with replacement; each draw a fresh field with
 *     its own z and effect), every kept-bin instance of the drawn field.
 *  5. The FROZEN Tier-2 analysis: field-cluster bootstrap R = 2000, Δlog-loss CI, conditional-permutation null
 *     P = 200, the per-family rule (literal: ΔAUC > 0 in >= 2 held-out families; also reported: >= ceil(2F/3)).
 *     The permutation null is computed only when every other condition of "added-value" holds, which leaves every
 *     verdict unchanged.
 *  POWER = P(added-value | γ̄ = γ*); NULL RESOLUTION = P(no-added-value | γ̄ = 0). Every simulation's PRNG is seeded
 *  from the power seed and its cell label, so every number is reproducible from the report.
 */
import { AnalysisModel, AnalysisRng, auc, percentileInterval, sigmoid, type HzkInstance } from "./analysis.ts";
import { FEATURE_SETS } from "./features.ts";
import { HZK_PROTOCOL, type Study } from "./protocol.ts";
import { Stream } from "./rng.ts";

const INJ = "z_injected";

interface Pool { fieldId: string; family: string; rows: HzkInstance[] }

function fnv64(s: string): bigint {
  let h = BigInt("0xcbf29ce484222325");
  const p = BigInt("0x100000001b3");
  const M = (BigInt(1) << BigInt(64)) - BigInt(1);
  for (let i = 0; i < s.length; i++) { h ^= BigInt(s.charCodeAt(i)); h = (h * p) & M; }
  return h;
}

function baseLogits(train: readonly HzkInstance[], all: readonly HzkInstance[], attack: string, Bp: string[]): Map<HzkInstance, number> {
  const m = new AnalysisModel(train, Bp, attack, HZK_PROTOCOL.analysis.lambda);
  const out = new Map<HzkInstance, number>();
  for (const i of all) {
    const p = Math.min(Math.max(m.prob(i.features), 1e-12), 1 - 1e-12);
    out.set(i, Math.log(p / (1 - p)));
  }
  return out;
}

/** True ΔAUC at γ on the development set (common random numbers: the same z and uniforms for every γ). */
function trueDeltaAuc(dev: readonly HzkInstance[], ell: Map<HzkInstance, number>, gamma: number, reps: number, seed: string): number {
  const fields = [...new Set(dev.map((i) => i.fieldId))];
  let acc = 0;
  let used = 0;
  for (let r = 0; r < reps; r++) {
    const s = new Stream(`${seed}/calibration/${r}`);
    const z = new Map(fields.map((f) => [f, s.normal()]));
    const u = dev.map(() => s.unit());
    const ys = dev.map((i, k) => (u[k] < sigmoid(ell.get(i)! + gamma * z.get(i.fieldId)!) ? 1 : 0));
    const a1 = auc(dev.map((i) => ell.get(i)! + gamma * z.get(i.fieldId)!), ys);
    const a0 = auc(dev.map((i) => ell.get(i)!), ys);
    if (a1 === null || a0 === null) continue;
    acc += a1 - a0;
    used++;
  }
  return used ? acc / used : NaN;
}

export function calibrateGamma(dev: readonly HzkInstance[], ell: Map<HzkInstance, number>, target: number, seed: string): { gamma: number | null; achieved: number; maxAchievable: number } {
  const reps = 60;
  let lo = 0, hi = 8;
  const maxAch = trueDeltaAuc(dev, ell, hi, reps, seed);
  if (!(maxAch >= target)) return { gamma: null, achieved: maxAch, maxAchievable: maxAch };
  for (let it = 0; it < 30; it++) {
    const mid = (lo + hi) / 2;
    if (trueDeltaAuc(dev, ell, mid, reps, seed) < target) lo = mid; else hi = mid;
  }
  return { gamma: hi, achieved: trueDeltaAuc(dev, ell, hi, reps, seed), maxAchievable: maxAch };
}

/**
 * The frozen field-cluster bootstrap of Tier 2 (analysis.ts), computed through per-field-pair counts: a resample is a
 * multiset of fields, so its Mann–Whitney AUC is sum_{f,g} w_f w_g C[f][g] / (P·N), C[f][g] = #(pos in f, neg in g,
 * pos > neg) + 0.5·#ties, and its mean log loss sum_f w_f L_f / sum_f w_f n_f. Same draws (k per resample, in
 * order), same skip rule; equal to the instance-level computation up to rounding (held by the engine test).
 */
export function clusterBootstrap(p0: number[], p1: number[], yh: number[], fieldRows: number[][], rng: AnalysisRng): { dA: number[]; dL: number[] } {
  const fields = fieldRows;
  const stats = (p: number[]) => {
    const k = fields.length;
    const pos = fieldRows.map((rows) => rows.filter((r) => yh[r] === 1).map((r) => p[r]).sort((a, b) => a - b));
    const neg = fieldRows.map((rows) => rows.filter((r) => yh[r] === 0).map((r) => p[r]).sort((a, b) => a - b));
    const C = Array.from({ length: k }, () => new Float64Array(k));
    for (let f = 0; f < k; f++) for (let g = 0; g < k; g++) {
      const P = pos[f], N = neg[g];
      let c = 0, j = 0, jEq = 0;
      for (const v of P) {
        while (j < N.length && N[j] < v) j++;
        jEq = j;
        while (jEq < N.length && N[jEq] === v) jEq++;
        c += j + 0.5 * (jEq - j);
      }
      C[f][g] = c;
    }
    const L = fieldRows.map((rows) => rows.reduce((acc, r) => {
      const q = Math.min(Math.max(p[r], 1e-15), 1 - 1e-15);
      return acc - (yh[r] * Math.log(q) + (1 - yh[r]) * Math.log(1 - q));
    }, 0));
    return { C, L, np: pos.map((x) => x.length), nn: neg.map((x) => x.length) };
  };
  const S0 = stats(p0);
  const S1 = stats(p1);
  const dA: number[] = [];
  const dL: number[] = [];
  const w = new Float64Array(fields.length);
  for (let r = 0; r < HZK_PROTOCOL.analysis.bootstrap; r++) {
    w.fill(0);
    for (let t = 0; t < fields.length; t++) w[rng.index(fields.length)]++;
    let P = 0, N = 0, n = 0;
    for (let f = 0; f < fields.length; f++) { P += w[f] * S0.np[f]; N += w[f] * S0.nn[f]; n += w[f] * fieldRows[f].length; }
    if (P === 0 || N === 0) continue;
    let c0 = 0, c1 = 0, l0 = 0, l1 = 0;
    for (let f = 0; f < fields.length; f++) {
      if (!w[f]) continue;
      l0 += w[f] * S0.L[f]; l1 += w[f] * S1.L[f];
      const r0 = S0.C[f], r1 = S1.C[f];
      for (let g = 0; g < fields.length; g++) if (w[g]) { c0 += w[f] * w[g] * r0[g]; c1 += w[f] * w[g] * r1[g]; }
    }
    dA.push((c1 - c0) / (P * N));
    dL.push((l1 - l0) / n);
  }
  return { dA, dL };
}

export type Verdict = "added-value" | "no-added-value" | "inconclusive" | "insufficient" | "fit-failure";

/**
 * The frozen Tier-2 decision on one simulated (train, held) pair: the v1 CI rule, the Δlog-loss rule, the
 * conditional-permutation null (P = 200, strata as frozen) and the per-family rule as the checker states it
 * (ΔAUC > 0 in at least 2 held-out families). Also returned: the number of positive families, so a proportional
 * family rule (at least ceil(2F/3) of F families) can be reported beside the literal one for F > 3.
 */
export function frozenTier2(train: readonly HzkInstance[], held: readonly HzkInstance[], attack: string, study: Study, Z: string[], rng: AnalysisRng): {
  verdict: Verdict; verdictProportional: Verdict; deltaAuc: number | null; ci: [number, number] | null; famPos: number; families: number;
} {
  const lambda = HZK_PROTOCOL.analysis.lambda;
  const Bp = FEATURE_SETS.Bplus[study];
  const fams = [...new Set(held.map((i) => i.family))].sort();
  if (!held.length || new Set(train.map((i) => i.labels[attack])).size < 2) return { verdict: "insufficient", verdictProportional: "insufficient", deltaAuc: null, ci: null, famPos: 0, families: fams.length };
  const yh = held.map((i) => i.labels[attack]);
  const m0 = new AnalysisModel(train, Bp, attack, lambda);
  const m1 = new AnalysisModel(train, [...Bp, ...Z], attack, lambda);
  const p0 = held.map((i) => m0.prob(i.features));
  const p1 = held.map((i) => m1.prob(i.features));
  const a0 = auc(p0, yh);
  const a1 = auc(p1, yh);
  const fields = [...new Set(held.map((i) => i.fieldId))].sort();
  const byField = new Map<string, number[]>(fields.map((f) => [f, []]));
  held.forEach((i, k) => byField.get(i.fieldId)!.push(k));
  const { dA, dL } = clusterBootstrap(p0, p1, yh, fields.map((f) => byField.get(f)!), rng);
  const ci = percentileInterval(dA);
  const llci = percentileInterval(dL);
  const deltaAuc = a0 !== null && a1 !== null ? a1 - a0 : null;
  let famPos = 0;
  for (const F of fams) {
    const k = held.map((i, n) => (i.family === F ? n : -1)).filter((n) => n >= 0);
    const ys = k.map((n) => yh[n]);
    const f0 = auc(k.map((n) => p0[n]), ys);
    const f1 = auc(k.map((n) => p1[n]), ys);
    if (f0 !== null && f1 !== null && f1 - f0 > 0) famPos++;
  }
  const nullResult = Boolean(ci && -0.02 < ci[0] && ci[1] < 0.02);
  const fallback: Verdict = nullResult ? "no-added-value" : "inconclusive";
  const others = Boolean(ci && llci && ci[0] > 0.02 && llci[1] < 0 && deltaAuc !== null && famPos >= 2);
  if (!others) return { verdict: fallback, verdictProportional: fallback, deltaAuc, ci, famPos, families: fams.length };
  // Conditional permutation null (only now can it change the verdict).
  const stratum = (i: HzkInstance) => `${Math.trunc(i.features.is_cyclotomic)}|${Math.trunc(i.features.has_proper_subfield)}|${i.splitClass}`;
  const nulls: number[] = [];
  for (let p = 0; p < HZK_PROTOCOL.analysis.permutations; p++) {
    const perm = (part: readonly HzkInstance[]) => {
      const groups = new Map<string, number[]>();
      part.forEach((i, k) => { const s = stratum(i); if (!groups.has(s)) groups.set(s, []); groups.get(s)!.push(k); });
      const feats = part.map((i) => ({ ...i.features }));
      for (const key of [...groups.keys()].sort()) {
        const members = groups.get(key)!;
        const pm = [...members];
        for (let a = pm.length - 1; a > 0; a--) { const b = rng.index(a + 1); const t = pm[a]; pm[a] = pm[b]; pm[b] = t; }
        members.forEach((dst, i) => { for (const z of Z) feats[dst][z] = part[pm[i]].features[z]; });
      }
      return feats;
    };
    const tf = perm(train);
    const hf = perm(held);
    // Warm start from the unpermuted B+ + Z fit: within-stratum permutation keeps every column's multiset, so the
    // standardisation is unchanged, and the strictly convex objective has one optimum (Newton from zero reaches the
    // same one); this only shortens the iterations.
    // A warm start far from a permutation's optimum can underflow the Newton weights (singular Hessian); the fit is
    // then repeated from zero exactly as the frozen analysis does it.
    const permRows = train.map((i, k) => ({ features: tf[k], labels: i.labels }));
    let m: AnalysisModel;
    try {
      m = new AnalysisModel(permRows, [...Bp, ...Z], attack, lambda, [m1.intercept, ...m1.weights]);
    } catch (e) {
      if (!(e instanceof Error) || e.message !== "singular system") throw e;
      m = new AnalysisModel(permRows, [...Bp, ...Z], attack, lambda);
    }
    const a = auc(hf.map((f) => m.prob(f)), yh);
    if (a !== null && a0 !== null) nulls.push(a - a0);
  }
  nulls.sort((x, y) => x - y);
  const n95 = nulls.length ? nulls[Math.ceil(0.95 * (nulls.length - 1))] : null;
  const positive = n95 !== null && deltaAuc !== null && deltaAuc > n95;
  return {
    verdict: positive ? "added-value" : fallback,
    verdictProportional: positive && famPos >= Math.ceil((2 * fams.length) / 3) ? "added-value" : fallback,
    deltaAuc, ci, famPos, families: fams.length,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Variance components of the effect (development, real labels), by the method of moments.

function deltaOn(rows: readonly HzkInstance[], m0: AnalysisModel, m1: AnalysisModel, attack: string): number | null {
  const ys = rows.map((i) => i.labels[attack]);
  const a0 = auc(rows.map((i) => m0.prob(i.features)), ys);
  const a1 = auc(rows.map((i) => m1.prob(i.features)), ys);
  return a0 === null || a1 === null ? null : a1 - a0;
}

function variance(v: readonly number[]): number {
  if (v.length < 2) return 0;
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
}

/**
 * Between-family and between-field variance of ΔAUC(B⁺ + Z vs B⁺) on development, leave-one-family-out:
 *   τ_F² = max(0, Var_F(ΔAUC_F) − mean_F s_F²), s_F² the field-bootstrap sampling variance of ΔAUC_F;
 *   τ_f² = max(0, mean_F Var_{f∈F}(ΔAUC_f) − mean_f s_f²), s_f² the instance-bootstrap sampling variance of a
 *          field's ΔAUC (fields with both outcomes only).
 */
export function varianceComponents(dev: readonly HzkInstance[], attack: string, study: Study, seed: string): Record<string, unknown> & { tauFamily: number; tauField: number } {
  const lambda = HZK_PROTOCOL.analysis.lambda;
  const Bp = FEATURE_SETS.Bplus[study];
  const Z = FEATURE_SETS.Z[study];
  const fams = [...new Set(dev.map((i) => i.family))].sort();
  const famRows: { family: string; delta: number; s2: number; fieldDeltas: number[]; fieldS2: number[] }[] = [];
  const rng = new AnalysisRng(fnv64(`${seed}/variance-components`));
  const R = 200;
  for (const F of fams) {
    const train = dev.filter((i) => i.family !== F);
    const test = dev.filter((i) => i.family === F);
    if (new Set(train.map((i) => i.labels[attack])).size < 2) continue;
    const m0 = new AnalysisModel(train, Bp, attack, lambda);
    const m1 = new AnalysisModel(train, [...Bp, ...Z], attack, lambda);
    const d = deltaOn(test, m0, m1, attack);
    if (d === null) continue;
    const fieldIds = [...new Set(test.map((i) => i.fieldId))].sort();
    const boots: number[] = [];
    for (let r = 0; r < R; r++) {
      const rows: HzkInstance[] = [];
      for (let t = 0; t < fieldIds.length; t++) { const f = fieldIds[rng.index(fieldIds.length)]; rows.push(...test.filter((i) => i.fieldId === f)); }
      const x = deltaOn(rows, m0, m1, attack);
      if (x !== null) boots.push(x);
    }
    const fieldDeltas: number[] = [];
    const fieldS2: number[] = [];
    for (const f of fieldIds) {
      const rows = test.filter((i) => i.fieldId === f);
      const x = deltaOn(rows, m0, m1, attack);
      if (x === null) continue;
      fieldDeltas.push(x);
      const fb: number[] = [];
      for (let r = 0; r < R; r++) {
        const rr: HzkInstance[] = [];
        for (let t = 0; t < rows.length; t++) rr.push(rows[rng.index(rows.length)]);
        const y = deltaOn(rr, m0, m1, attack);
        if (y !== null) fb.push(y);
      }
      if (fb.length > 1) fieldS2.push(variance(fb));
    }
    famRows.push({ family: F, delta: d, s2: variance(boots), fieldDeltas, fieldS2 });
  }
  const between = variance(famRows.map((r) => r.delta));
  const within = famRows.length ? famRows.reduce((s, r) => s + r.s2, 0) / famRows.length : 0;
  const tauFamily = Math.sqrt(Math.max(0, between - within));
  const fieldVarByFamily = famRows.filter((r) => r.fieldDeltas.length >= 2).map((r) => variance(r.fieldDeltas));
  const allS2 = famRows.flatMap((r) => r.fieldS2);
  const fieldBetween = fieldVarByFamily.length ? fieldVarByFamily.reduce((s, x) => s + x, 0) / fieldVarByFamily.length : 0;
  const fieldWithin = allS2.length ? allS2.reduce((s, x) => s + x, 0) / allS2.length : 0;
  const tauField = Math.sqrt(Math.max(0, fieldBetween - fieldWithin));
  return {
    families: famRows.map((r) => ({ family: r.family, deltaAuc: r.delta, samplingVar: r.s2, fieldsWithDelta: r.fieldDeltas.length })),
    familyDeltaVariance: between, familySamplingVariance: within, tauFamily,
    fieldDeltaVariance: fieldBetween, fieldSamplingVariance: fieldWithin, tauField,
  };
}

// ---------------------------------------------------------------------------------------------------------------

/** One worker's share of a cell (sums; finalizeCells combines the workers and computes the rates and means). */
export interface PowerCell {
  families: number; fieldsPerFamily: number; effect: number; gamma: number; simulations: number;
  verdicts: Record<string, number>; verdictsProportional: Record<string, number>;
  widthSum: number; widthN: number; dSum: number; dN: number;
  power?: number; powerProportional?: number; nullResolution?: number; meanCiWidth?: number; meanDeltaAuc?: number;
}

export function finalizeCells(parts: readonly PowerCell[]): PowerCell[] {
  const map = new Map<string, PowerCell>();
  for (const p of parts) {
    const key = `${p.families}/${p.fieldsPerFamily}/${p.effect}`;
    const c = map.get(key);
    if (!c) { map.set(key, JSON.parse(JSON.stringify(p))); continue; }
    c.simulations += p.simulations; c.widthSum += p.widthSum; c.widthN += p.widthN; c.dSum += p.dSum; c.dN += p.dN;
    for (const [v, n] of Object.entries(p.verdicts)) c.verdicts[v] = (c.verdicts[v] ?? 0) + n;
    for (const [v, n] of Object.entries(p.verdictsProportional)) c.verdictsProportional[v] = (c.verdictsProportional[v] ?? 0) + n;
  }
  const out = [...map.values()].sort((a, b) => a.families - b.families || a.fieldsPerFamily - b.fieldsPerFamily || b.effect - a.effect);
  for (const c of out) {
    c.meanCiWidth = c.widthN ? c.widthSum / c.widthN : NaN;
    c.meanDeltaAuc = c.dN ? c.dSum / c.dN : NaN;
    if (!c.simulations) continue;
    if (c.effect > 0) {
      c.power = (c.verdicts["added-value"] ?? 0) / c.simulations;
      c.powerProportional = (c.verdictsProportional["added-value"] ?? 0) / c.simulations;
    } else {
      c.nullResolution = (c.verdicts["no-added-value"] ?? 0) / c.simulations;
    }
  }
  return out;
}

/**
 * The power study of one analysable endpoint (development data restricted to its kept bins). Fields are nested in
 * families: each simulated held-out family j draws its effect γ_j = γ̄ + c·τ_F·N(0,1), each of its fields
 * γ_f = γ_j + c·τ_f·N(0,1), c = γ* ÷ 0.05 (ΔAUC to logit-slope scale near the target), γ̄ = γ* (effect) or 0 (null);
 * every field's instances are the kept-bin instances of a development field of the left-out pool, drawn with
 * replacement. Training families get the same random-effects labels.
 */
export function powerStudy(args: {
  instances: readonly HzkInstance[]; study: Study; attack: string; keptBins: readonly number[];
  families: readonly number[]; fieldsPerFamily: readonly number[]; simulations: number;
  shard?: { index: number; of: number };
}): Record<string, unknown> {
  const P = HZK_PROTOCOL.power;
  const { study, attack } = args;
  const Bp = FEATURE_SETS.Bplus[study];
  const Z = [...FEATURE_SETS.Z[study], INJ];
  const kept = new Set(args.keptBins);
  const dev = args.instances.filter((i) => i.study === study && i.split === "development" && i.errorModel === "compliant" && attack in i.labels && kept.has(Number(i.bin)));
  const seedBase = `${P.seed}/v2/${study}/${attack}`;
  if (new Set(dev.map((i) => i.labels[attack])).size < 2) return { study, attack, status: "insufficient: development labels have one class" };
  const pools = new Map<string, Pool[]>();
  for (const i of dev) {
    if (!pools.has(i.family)) pools.set(i.family, []);
    const fam = pools.get(i.family)!;
    let f = fam.find((p) => p.fieldId === i.fieldId);
    if (!f) { f = { fieldId: i.fieldId, family: i.family, rows: [] }; fam.push(f); }
    f.rows.push(i);
  }
  const ellAll = baseLogits(dev, dev, attack, Bp);
  const cal = calibrateGamma(dev, ellAll, P.injectedDeltaAuc, seedBase);
  const vc = varianceComponents(dev, attack, study, seedBase);
  const folds = new Map<string, { train: HzkInstance[]; ell: Map<HzkInstance, number> }>();
  for (const F of [...pools.keys()].filter((F) => pools.get(F)!.length >= 3).sort()) {
    const train = dev.filter((i) => i.family !== F);
    if (new Set(train.map((i) => i.labels[attack])).size < 2) continue;
    folds.set(F, { train, ell: baseLogits(train, dev, attack, Bp) });
  }
  const usable = [...folds.keys()];
  if (!usable.length || cal.gamma === null) return { study, attack, status: "insufficient: no usable leave-one-family-out fold or the 0.05 effect is not attainable", calibration: cal, varianceComponents: vc };
  const c = cal.gamma / P.injectedDeltaAuc;
  const sdFam = c * vc.tauFamily;
  const sdField = c * vc.tauField;
  const cells: PowerCell[] = [];
  let cellNo = 0;
  for (const nf of args.families) for (const k of args.fieldsPerFamily) for (const effect of [P.injectedDeltaAuc, 0]) {
    const myCell = cellNo++;
    const mean = effect === 0 ? 0 : cal.gamma;
    const cell: PowerCell = { families: nf, fieldsPerFamily: k, effect, gamma: mean, simulations: 0, verdicts: {}, verdictsProportional: {}, widthSum: 0, widthN: 0, dSum: 0, dN: 0 };
    for (let sim = 0; sim < args.simulations; sim++) {
      if (args.shard && (myCell * args.simulations + sim) % args.shard.of !== args.shard.index) continue;
      cell.simulations++;
      const label = `${seedBase}/F${nf}/k${k}/e${effect}/s${sim}`;
      const s = new Stream(label);
      const pool = usable[sim % usable.length];
      const { train, ell } = folds.get(pool)!;
      const famEffect = new Map<string, number>();
      const fieldEffect = new Map<string, { g: number; z: number }>();
      const tr = train.map((i) => {
        if (!famEffect.has(i.family)) famEffect.set(i.family, mean + sdFam * s.normal());
        if (!fieldEffect.has(i.fieldId)) fieldEffect.set(i.fieldId, { g: famEffect.get(i.family)! + sdField * s.normal(), z: s.normal() });
        const fe = fieldEffect.get(i.fieldId)!;
        const y = s.unit() < sigmoid(ell.get(i)! + fe.g * fe.z) ? 1 : 0;
        return { ...i, features: { ...i.features, [INJ]: fe.z }, labels: { [attack]: y } };
      });
      const src = pools.get(pool)!;
      const held: HzkInstance[] = [];
      for (let j = 0; j < nf; j++) {
        const gj = mean + sdFam * s.normal();
        for (let f = 0; f < k; f++) {
          const field = src[s.below(src.length)];
          const g = gj + sdField * s.normal();
          const z = s.normal();
          for (const i of field.rows) {
            const y = s.unit() < sigmoid(ell.get(i)! + g * z) ? 1 : 0;
            held.push({ ...i, family: `H${j + 1}`, fieldId: `sim-H${j + 1}-${String(f).padStart(3, "0")}`, features: { ...i.features, [INJ]: z }, labels: { [attack]: y } });
          }
        }
      }
      let r: ReturnType<typeof frozenTier2>;
      try {
        r = frozenTier2(tr, held, attack, study, Z, new AnalysisRng(fnv64(label)));
      } catch (e) {
        // The frozen Newton fit fails (singular Hessian: a separable simulated training set). The frozen analysis would
        // stop there too; the simulation counts it as "fit-failure" (neither verdict).
        if (!(e instanceof Error) || e.message !== "singular system") throw e;
        r = { verdict: "fit-failure" as Verdict, verdictProportional: "fit-failure" as Verdict, deltaAuc: null, ci: null, famPos: 0, families: nf };
      }
      cell.verdicts[r.verdict] = (cell.verdicts[r.verdict] ?? 0) + 1;
      cell.verdictsProportional[r.verdictProportional] = (cell.verdictsProportional[r.verdictProportional] ?? 0) + 1;
      if (r.ci) { cell.widthSum += r.ci[1] - r.ci[0]; cell.widthN++; }
      if (r.deltaAuc !== null) { cell.dSum += r.deltaAuc; cell.dN++; }
    }
    cells.push(cell);
  }
  const perField = [...pools.values()].flat().map((p) => p.rows.length);
  return {
    study, attack, status: "simulated", seed: seedBase, simulationsPerCell: args.simulations, keptBins: args.keptBins,
    developmentInstances: dev.length, developmentFields: perField.length,
    instancesPerFieldMean: perField.reduce((a, b) => a + b, 0) / perField.length,
    pseudoHeldOutPools: usable, calibration: cal, varianceComponents: vc, gammaScale: c, sdFamilyEffect: sdFam, sdFieldEffect: sdField, cells,
  };
}
