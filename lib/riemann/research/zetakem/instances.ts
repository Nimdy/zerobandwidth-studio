/**
 * Instances and attacks of H-ZK-1 (preregistration v2 §§A, B; v1 §3).
 *
 * The GRID: for each field, error model, conventional-hardness bin and decomposition class, the protocol's
 * `primesPerCell` surveyed primes whose hardness lies in the bin, closest to the bin centre (ties: smaller q).
 * 1R / 1M bin on the primal required root-Hermite factor; 1N on the Ducas–van Woerden overstretch ratio (v2 §B).
 *
 * Every instance's randomness comes from streams under
 *     H-CRYPTO-2/v1/inst/<study>/<fieldId>/<model>/b<bin>/<class>/q<q>
 * (…/secret, …/primal, …/chi2, …/uniform, …/keys), recorded with the instance.
 */
import { chiSquareAttack, type ChiSquareResult } from "./chi2.ts";
import { classify, maxMinResidueDegree, type FieldInvariants } from "./fields.ts";
import { geometryOf, hardness, instanceFeatures } from "./features.ts";
import type { FieldSpec } from "./families.ts";
import { gpBatch } from "./pari.ts";
import { invMod, mulMod, toPari } from "./poly.ts";
import { ERROR_MODELS, FROZEN_SEED, HZK_PROTOCOL, SPLIT_CLASSES, type ErrorModel, type SplitClass, type Study } from "./protocol.ts";
import { stream } from "./rng.ts";
import { ntruKey, sampleError, uniformPoly } from "./samplers.ts";
import type { HzkInstance } from "./analysis.ts";

export interface Cell { study: Study; fieldId: string; model: ErrorModel; bin: number; binCentre: number; splitClass: SplitClass; q: number; hardness: number }

export interface InstanceRecord extends HzkInstance {
  instanceId: string;
  q: number;
  bin: number;
  binCentre: number;
  binAxis: "delta_primal" | "fatigue_ratio";
  stream: string;
  attacks: Record<string, Record<string, unknown>>;
}

export function gridFor(study: Study, inv: FieldInvariants, models: readonly ErrorModel[] = ERROR_MODELS): Cell[] {
  const P = HZK_PROTOCOL.moduli;
  const bins = study === "1N" ? P.fatigueRatioBins : study === "1M" ? P.modulePrimalDeltaBins : P.primalDeltaBins;
  const thr = maxMinResidueDegree(inv);
  const qs = Object.keys(inv.survey).map(Number).filter((q) => q >= 5).sort((a, b) => a - b);
  const cells: Cell[] = [];
  for (const model of models) {
    const hd = qs.map((q) => {
      const h = hardness(study, inv, model, q);
      return { q, v: study === "1N" ? (h.fatigue as number) : h.deltaPrimal, cls: classify(inv.survey[String(q)], thr) };
    });
    bins.forEach(([c, w], bin) => {
      for (const cls of SPLIT_CLASSES) {
        const inBin = hd.filter((x) => x.cls === cls && Math.abs(x.v - c) <= w);
        inBin.sort((a, b) => (Math.abs(a.v - c) - Math.abs(b.v - c)) || (a.q - b.q));
        for (const x of inBin.slice(0, P.primesPerCell)) {
          cells.push({ study, fieldId: inv.fieldId, model, bin, binCentre: c, splitClass: cls, q: x.q, hardness: x.v });
        }
      }
    });
  }
  return cells;
}

function cellLabel(c: Cell): string {
  return [FROZEN_SEED, "inst", c.study, c.fieldId, c.model, `b${c.bin}`, c.splitClass, `q${c.q}`].join("/");
}

const sub = (p: number[], q: number) => p.map((v) => ((v % q) + q) % q);
const addMod = (a: number[], b: number[], q: number) => a.map((v, i) => (v + b[i]) % q);

/** Ring-LWE (components = 1) or Module-LWE rank 2 (components = 2) data of one cell. */
function lweData(c: Cell, spec: FieldSpec, inv: FieldInvariants, components: number) {
  const geo = geometryOf(inv);
  const phi = spec.poly;
  const n = inv.n;
  const q = c.q;
  const label = cellLabel(c);
  const sSec = stream(label, "secret");
  const secret = Array.from({ length: components }, () => sampleError(c.model, geo, sSec));
  const secretMod = secret.map((s) => sub(s, q));
  const row = (s: ReturnType<typeof stream>) => {
    const a = Array.from({ length: components }, () => uniformPoly(n, q, s));
    const e = sampleError(c.model, geo, s);
    let b = sub(e, q);
    for (let k = 0; k < components; k++) b = addMod(b, mulMod(a[k], secretMod[k], phi, q), q);
    return { a, b };
  };
  const sPrimal = stream(label, "primal");
  const primalRows = components === 1 ? HZK_PROTOCOL.samples.primalRingSamples1R : HZK_PROTOCOL.samples.primalModuleRows1M;
  const primal = Array.from({ length: primalRows }, () => row(sPrimal));
  const sChi = stream(label, "chi2");
  const N = HZK_PROTOCOL.samples.chiSquareSamples;
  const chi = Array.from({ length: N }, () => row(sChi));
  const sUni = stream(label, "uniform");
  const uni = Array.from({ length: N }, () => ({ a: Array.from({ length: components }, () => uniformPoly(n, q, sUni)), b: uniformPoly(n, q, sUni) }));
  return { label, secret, primal, chi, uni };
}

export interface FieldRunResult { records: InstanceRecord[]; ms: number }

/** Generate and attack every cell of one field for one study. */
export async function runField(study: Study, spec: FieldSpec, inv: FieldInvariants, cells: readonly Cell[]): Promise<FieldRunResult> {
  const t0 = Date.now();
  const records: InstanceRecord[] = [];
  const phi = spec.poly;
  const phiText = toPari(phi);
  const budget = HZK_PROTOCOL.attacks.budgetMs;
  const base = (c: Cell, label: string): InstanceRecord => ({
    instanceId: label.slice(FROZEN_SEED.length + 6),
    study, split: spec.split === "heldout" ? "heldout" : "development", family: spec.family, fieldId: spec.fieldId,
    errorModel: c.model, splitClass: c.splitClass,
    features: instanceFeatures(study, inv, phi, c.model, c.q, c.splitClass),
    labels: {}, q: c.q, bin: c.bin, binCentre: c.binCentre, binAxis: study === "1N" ? "fatigue_ratio" : "delta_primal",
    stream: label, attacks: {},
  });
  if (study === "1N") {
    const calls: string[] = [];
    for (const c of cells) {
      const label = cellLabel(c);
      const s = stream(label, "keys");
      let f: number[];
      let finv: number[] | null = null;
      let tries = 0;
      do { f = ntruKey(c.model, inv.n, s); tries++; finv = f.some((v) => v !== 0) ? invMod(sub(f, c.q), phi, c.q) : null; } while (!finv && tries < 1000);
      if (!finv) throw new Error(`${label}: no invertible f in 1000 draws`);
      let g: number[];
      let gTries = 0;
      do { g = ntruKey(c.model, inv.n, s); gTries++; } while (g.every((v) => v % c.q === 0) && gTries < 1000);
      const h = mulMod(sub(g, c.q), finv, phi, c.q);
      const rec = base(c, label);
      rec.attacks.keys = { fDraws: tries, gDraws: gTries };
      records.push(rec);
      calls.push(`hzkNtru("${rec.instanceId}", ${phiText}, ${c.q}, ${toPari(h)}, ${toPari(f)}, ${toPari(g)}, prep, ${inv.subfieldCount > 0 ? 1 : 0})`);
    }
    const out = await gpBatch(["hzk-common.gp", "hzk-attacks.gp"], calls, { setup: `prep = hzkNtruPrepare(${phiText});`, timeoutMs: 600_000 });
    out.forEach((r, i) => {
      const rec = records[i];
      if (r.id !== rec.instanceId) throw new Error("GP record order mismatch");
      const fullMs = Number(r.A1fullMs);
      const a1Ms = Number(r.A1ms);
      const a1Applicable = r.A1applicable === true;
      rec.labels.A1full = r.A1full === true && fullMs <= budget.A1full ? 1 : 0;
      rec.labels.A1 = a1Applicable && r.A1 === true && a1Ms <= budget.A1 ? 1 : 0;
      rec.attacks.A1full = { success: r.A1full, ms: fullMs, shortestNormSq: r.A1fullShortestNormSq, overBudget: fullMs > budget.A1full };
      rec.attacks.A1 = { applicable: a1Applicable, notRunReason: a1Applicable ? null : "no proper subfield (label 0, not run)", success: r.A1, ms: a1Ms, subfieldsTried: Number(r.A1subfieldsTried), successDegree: Number(r.A1successDegree), overBudget: a1Ms > budget.A1 };
    });
    return { records, ms: Date.now() - t0 };
  }
  const components = study === "1R" ? 1 : 2;
  const chiName = study === "1R" ? "A2" : "A2M";
  const primalName = study === "1R" ? "A3" : "A3M";
  const calls: string[] = [];
  for (const c of cells) {
    const d = lweData(c, spec, inv, components);
    const rec = base(c, d.label);
    const chi: ChiSquareResult = chiSquareAttack({
      phi, q: c.q,
      a: Array.from({ length: components }, (_, k) => d.chi.map((r) => r.a[k])), b: d.chi.map((r) => r.b),
      uniformA: Array.from({ length: components }, (_, k) => d.uni.map((r) => r.a[k])), uniformB: d.uni.map((r) => r.b),
      budgetMs: budget[chiName],
    });
    rec.labels[chiName] = chi.success ? 1 : 0;
    rec.attacks[chiName] = { ...chi, notRunReason: chi.applicable ? null : "no degree-1 prime above q (label 0)" };
    const A = `[${d.primal.map((r) => r.a.map((p) => toPari(p)).join(",")).join(";")}]`;
    const B = `[${d.primal.map((r) => toPari(r.b)).join(",")}]`;
    const S = `[${d.secret.map((s) => toPari(s)).join(",")}]`;
    calls.push(`hzkPrimal("${rec.instanceId}", ${phiText}, ${c.q}, ${A}, ${B}, ${S}, ${HZK_PROTOCOL.samples.embeddingT})`);
    records.push(rec);
  }
  const out = await gpBatch(["hzk-common.gp", "hzk-attacks.gp"], calls, { timeoutMs: 600_000 });
  out.forEach((r, i) => {
    const rec = records[i];
    if (r.id !== rec.instanceId) throw new Error("GP record order mismatch");
    const ms = Number(r.ms);
    rec.labels[primalName] = r.success === true && ms <= budget[primalName] ? 1 : 0;
    rec.attacks[primalName] = { success: r.success, ms, dimension: Number(r.dimension), shortestNormSq: r.shortestNormSq, overBudget: ms > budget[primalName] };
  });
  return { records, ms: Date.now() - t0 };
}
