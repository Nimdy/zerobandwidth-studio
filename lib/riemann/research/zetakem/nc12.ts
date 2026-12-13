/**
 * NC-1 and NC-2 (preregistration v1 §1, kept by v2 §F), the analysis-level negative controls. They need held-out
 * data, so only a qualification dataset runs them (protocol choice C24). They use their OWN PRNG streams (splitmix64
 * seeded by FNV-1a of "<analysis seed>/NC-1" and "/NC-2"), never the checker's frozen stream.
 *  NC-1: the Z block is permuted across FIELDS (each field's Z vector is reassigned to another field by one
 *        Fisher–Yates permutation of the sorted field ids, development and held-out separately); the Tier-1 ΔAUC
 *        (B + Z_perm vs B) 95 % bootstrap interval must contain 0.
 *  NC-2: the Z block is replaced by as many standard-normal columns, one value per field; the same requirement.
 * The bootstrap is the frozen one (R resamples of held-out fields); no permutation null is computed (P = 0).
 */
import { analyseComparison, AnalysisRng, type HzkDataset, type HzkInstance } from "./analysis.ts";

function fnv64(s: string): bigint {
  let h = BigInt("0xcbf29ce484222325");
  const M = (BigInt(1) << BigInt(64)) - BigInt(1);
  for (let i = 0; i < s.length; i++) { h ^= BigInt(s.charCodeAt(i)); h = (h * BigInt("0x100000001b3")) & M; }
  return h;
}

function fieldLevel(insts: readonly HzkInstance[], study: string, Z: string[], make: (fieldIds: string[], rng: AnalysisRng) => Map<string, number[]>, rng: AnalysisRng): HzkInstance[] {
  const out: HzkInstance[] = [];
  for (const split of ["development", "heldout"]) {
    const part = insts.filter((i) => i.study === study && i.split === split);
    const ids = [...new Set(part.map((i) => i.fieldId))].sort();
    const zOf = make(ids, rng);
    for (const i of part) {
      const z = zOf.get(i.fieldId)!;
      const f = { ...i.features };
      Z.forEach((name, k) => { f[name] = z[k]; });
      out.push({ ...i, features: f });
    }
  }
  return out;
}

export function negativeControls12(dataset: HzkDataset): Record<string, unknown> {
  if (!dataset.instances.some((i) => i.split === "heldout")) return { status: "not run: no held-out data (development build)" };
  const out: Record<string, unknown> = {};
  for (const [study, attack] of dataset.analysis.comparisons) {
    const Z = dataset.featureSets.Z[study];
    if (!Z) continue;
    const res: Record<string, unknown> = {};
    for (const id of ["NC-1", "NC-2"] as const) {
      const rng = new AnalysisRng(fnv64(`${dataset.analysis.seed}/${id}/${study}/${attack}`));
      const insts = fieldLevel(dataset.instances, study, Z, (ids, r) => {
        const m = new Map<string, number[]>();
        if (id === "NC-1") {
          const firstOf = new Map<string, HzkInstance>();
          for (const i of dataset.instances) if (i.study === study && !firstOf.has(i.fieldId)) firstOf.set(i.fieldId, i);
          const perm = [...ids];
          for (let a = perm.length - 1; a > 0; a--) { const b = r.index(a + 1); const t = perm[a]; perm[a] = perm[b]; perm[b] = t; }
          ids.forEach((f, k) => m.set(f, Z.map((z) => firstOf.get(perm[k])!.features[z])));
        } else {
          const unit = () => Number(r.next() >> BigInt(11)) / 9007199254740992;
          ids.forEach((f) => m.set(f, Z.map(() => Math.sqrt(-2 * Math.log(1 - unit())) * Math.cos(2 * Math.PI * unit()))));
        }
        return m;
      }, rng);
      const ds: HzkDataset = { ...dataset, analysis: { ...dataset.analysis, permutations: 0, comparisons: [[study, attack]] }, instances: [...dataset.instances.filter((i) => i.study !== study), ...insts] };
      const r = analyseComparison(study, attack, ds, rng);
      const ci = r.tier1?.deltaAucCi ?? null;
      res[id] = { status: r.status, deltaAuc: r.tier1?.deltaAuc ?? null, deltaAucCi: ci, pass: r.status !== "analysed" ? null : Boolean(ci && ci[0] <= 0 && ci[1] >= 0) };
    }
    out[`${study}/${attack}`] = res;
  }
  return out;
}

/**
 * The FINAL per-endpoint verdict (preregistration v1 §5 "Validity", v2 §F per study, v3 §§1 and 5). One function
 * applies, in this order:
 *  1. an uninformative endpoint keeps "uninformative at the tested parameter scale" (no Tier-2 verdict exists);
 *  2. the build's controls (PC-1, PC-M, PC-2, NC-3, NC-N) INVALID makes every analysed endpoint "invalid";
 *  3. NC-1 or NC-2 failing for that endpoint (its interval excludes 0, on either side) makes it "invalid": the frozen
 *     analysis then moves ΔAUC for an uninformative block, so its Tier-2 reading cannot be trusted;
 *  4. otherwise the frozen Tier-2 verdict, with the held-out design's label ("underpowered") and achieved power.
 * Fixed 2026-12-03: before this, controls.json said VALID while the frozen rule also required NC-1/NC-2.
 */
export type FinalVerdict = {
  endpoint: string;
  verdict: string;
  frozenTier2Verdict: string | null;
  reasons: string[];
  label: string | null;
  achieved: { power: number; nullResolution: number } | null;
};

export function finalVerdicts(
  analysis: { results: { study: string; attack: string; status: string; tier2Verdict?: string | null }[] },
  nc12: Record<string, unknown>,
  controls: { status: string; reasons?: string[] },
  design: { label: string; achieved: Record<string, { power: number; nullResolution: number }> },
): FinalVerdict[] {
  return analysis.results.map((r) => {
    const endpoint = `${r.study}/${r.attack}`;
    const base = { endpoint, frozenTier2Verdict: r.tier2Verdict ?? null, label: null, achieved: null };
    if (r.status !== "analysed") return { ...base, verdict: r.tier2Verdict ?? r.status, reasons: [r.status] };
    const reasons: string[] = [];
    if (controls.status !== "VALID") reasons.push(`build controls ${controls.status}: ${(controls.reasons ?? []).join("; ")}`);
    const nc = (nc12[endpoint] ?? {}) as Record<string, { pass: boolean | null; deltaAucCi: [number, number] | null }>;
    for (const id of ["NC-1", "NC-2"]) {
      const c = nc[id];
      if (!c || c.pass === null) reasons.push(`${id} not run`);
      else if (!c.pass) reasons.push(`${id} failed: Tier-1 ΔAUC interval [${c.deltaAucCi?.map((v) => v.toFixed(4)).join(", ")}] excludes 0`);
    }
    if (reasons.length) return { ...base, verdict: "invalid", reasons };
    return { ...base, verdict: r.tier2Verdict ?? "insufficient", reasons: [], label: design.label, achieved: design.achieved[endpoint] ?? null };
  });
}
