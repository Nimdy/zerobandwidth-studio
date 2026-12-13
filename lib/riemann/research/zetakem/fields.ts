/**
 * Field invariants through PARI (gp/hzk-field.gp) and the decomposition classes of the surveyed primes.
 */
import { gpBatch, gpBig, gpReal } from "./pari.ts";
import { HZK_PROTOCOL, FROZEN_SEED, type SplitClass } from "./protocol.ts";
import { toPari } from "./poly.ts";
import { stream } from "./rng.ts";
import { ntruKey } from "./samplers.ts";
import type { FieldSpec } from "./families.ts";

export interface SubfieldInfo { deg: number; pol: string; emb: string; meanNormSq: number }

export interface FieldInvariants {
  fieldId: string;
  n: number;
  r1: number;
  r2: number;
  polDisc: string;
  discSquarefree: boolean;
  dK: string;
  index: string;
  logAbsDK: number;
  rootDisc: number;
  h: string;
  regulator: number;
  w: string;
  grhConditional: true;
  bnfMs: number;
  automorphisms: number;
  galois: boolean;
  cyclotomicM: number;
  subfieldCount: number;
  largestSubfieldDegree: number;
  subfields: SubfieldInfo[];
  absEmbeddings: number[];
  kappaV: number;
  tweakSingularMax: number;
  tweakSingularMin: number;
  tweak: number[][];
  expansion2: string;
  normInf: string;
  /** q → sorted residue degrees of the primes above q (q coprime to poldisc(f)). */
  survey: Record<string, number[]>;
  abdKeyStream: string;
  gpMs: number;
}

export function abdKeys(spec: FieldSpec): { label: string; keys: [number[], number[]][] } {
  const label = [FROZEN_SEED, "abd-keys", spec.fieldId].join("/");
  const s = stream(label);
  const keys: [number[], number[]][] = [];
  for (let i = 0; i < HZK_PROTOCOL.estimators.abdKeyDraws; i++) keys.push([ntruKey("compliant", spec.degree, s), ntruKey("compliant", spec.degree, s)]);
  return { label, keys };
}

export async function fieldInvariants(spec: FieldSpec): Promise<FieldInvariants> {
  const t0 = Date.now();
  const { label, keys } = abdKeys(spec);
  const keyText = `[${keys.map(([f, g]) => `[${toPari(f)},${toPari(g)}]`).join(",")}]`;
  const [r] = await gpBatch(["hzk-common.gp", "hzk-field.gp"], [`hzkField(${toPari(spec.poly)}, ${HZK_PROTOCOL.moduli.surveyMax}, ${keyText})`], { timeoutMs: 600_000 });
  if (r.irreducible !== true) throw new Error(`${spec.fieldId}: not irreducible`);
  const survey: Record<string, number[]> = {};
  for (const [q, degs] of r.survey as [number, number[]][]) survey[String(q)] = degs;
  return {
    fieldId: spec.fieldId,
    n: Number(r.n), r1: Number(r.r1), r2: Number(r.r2),
    polDisc: String(gpBig(r.polDisc)), discSquarefree: r.discSquarefree === true,
    dK: String(gpBig(r.dK)), index: String(gpBig(r.index)),
    logAbsDK: gpReal(r.logAbsDK), rootDisc: gpReal(r.rootDisc),
    h: String(gpBig(r.h)), regulator: gpReal(r.regulator), w: String(gpBig(r.w)), grhConditional: true, bnfMs: Number(r.bnfMs),
    automorphisms: Number(r.automorphisms), galois: r.galois === true, cyclotomicM: Number(r.cyclotomicM),
    subfieldCount: Number(r.subfieldCount), largestSubfieldDegree: Number(r.largestSubfieldDegree),
    subfields: (r.subfields as Record<string, unknown>[]).map((s) => ({ deg: Number(s.deg), pol: String(s.pol), emb: String(s.emb), meanNormSq: gpReal(s.meanNormSq) })),
    absEmbeddings: (r.absEmbeddings as string[]).map(gpReal),
    kappaV: gpReal(r.kappaV),
    tweakSingularMax: gpReal(r.tweakSingularMax), tweakSingularMin: gpReal(r.tweakSingularMin),
    tweak: (r.tweak as string[][]).map((row) => row.map(gpReal)),
    expansion2: String(gpBig(r.expansion2)), normInf: String(gpBig(r.normInf)),
    survey, abdKeyStream: label, gpMs: Date.now() - t0,
  };
}

/** The field's most inert pattern (C14): the largest minimum residue degree over the survey. */
export function maxMinResidueDegree(inv: FieldInvariants): number {
  let best = 0;
  for (const degs of Object.values(inv.survey)) best = Math.max(best, degs[0]);
  return best;
}

export function classify(degs: readonly number[], inertThreshold: number): SplitClass {
  if (degs.every((d) => d === 1)) return "split";
  if (degs[0] >= inertThreshold && inertThreshold > 1) return "inert";
  return "mixed";
}
