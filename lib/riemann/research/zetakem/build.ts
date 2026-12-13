/**
 * The H-ZK-1 dataset build, as library functions the CLI (scripts/riemann/research/hzk-build.mjs) sequences and a
 * later governed lane can wrap. Purposes:
 *  - "development": development families only. Held-out families are NEVER generated, attacked or read.
 *  - "qualification": also generates the held-out families (the single read the ledger records), checks v2 §E
 *    independence and refuses to continue on any isomorphic (held-out, development) pair.
 */
import { createHash } from "node:crypto";

import { analyseDataset, HZK_DATASET_SCHEMA, type HzkDataset } from "./analysis.ts";
import { developmentFields, heldOutFields, heldOutIndependence, type FieldSet, type FieldSpec } from "./families.ts";
import { FEATURE_SETS } from "./features.ts";
import { fieldInvariants, type FieldInvariants } from "./fields.ts";
import { gridFor, runField, type InstanceRecord } from "./instances.ts";
import { ATTACKS, HZK_CHOICES, HZK_PROTOCOL, STUDIES, type Study } from "./protocol.ts";

export type Purpose = "development" | "qualification";
export interface BuiltField { spec: FieldSpec; inv: FieldInvariants }

export function protocolRecord(): Record<string, unknown> {
  return { protocol: HZK_PROTOCOL, choices: HZK_CHOICES, featureSets: FEATURE_SETS };
}
export function sha256(text: string | Buffer): string {
  return createHash("sha256").update(text).digest("hex");
}

export const setOf = (study: Study): FieldSet => (study === "1M" ? "M" : "R");

async function pool<T, R>(items: readonly T[], concurrency: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => {
    for (;;) {
      const k = next++;
      if (k >= items.length) return;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

export async function buildFields(args: { purpose: Purpose; sets: readonly FieldSet[]; concurrency: number; fieldLimit?: number; log?: (s: string) => void }): Promise<{ fields: BuiltField[]; independence: Record<string, unknown> | null }> {
  const log = args.log ?? (() => {});
  const specs: FieldSpec[] = [];
  const independence: Record<string, unknown> = {};
  for (const set of args.sets) {
    const dev = await developmentFields(set);
    log(`set ${set}: ${dev.length} development fields`);
    specs.push(...dev);
    if (args.purpose === "qualification") {
      const held = await heldOutFields(set, dev, { purpose: "qualification" });
      const ind = await heldOutIndependence(held, dev);
      independence[set] = ind;
      if (ind.isomorphic.length) throw new Error(`REFUSED: held-out fields isomorphic to development fields: ${JSON.stringify(ind.isomorphic)}`);
      specs.push(...held);
    }
  }
  const chosen = args.fieldLimit ? specs.filter((s) => s.split === "development").slice(0, args.fieldLimit) : specs;
  const invs = await pool(chosen, args.concurrency, async (spec) => {
    const inv = await fieldInvariants(spec);
    log(`  ${spec.fieldId}: gp ${inv.gpMs} ms (bnfinit ${inv.bnfMs} ms), ${Object.keys(inv.survey).length} primes surveyed`);
    return inv;
  });
  return { fields: chosen.map((spec, i) => ({ spec, inv: invs[i] })), independence: args.purpose === "qualification" ? independence : null };
}

/** All instances of the fields assigned to one worker (fields with index % of === index), every study. */
export async function buildInstancesShard(fields: readonly BuiltField[], studies: readonly Study[], shard: { index: number; of: number }, log?: (s: string) => void): Promise<InstanceRecord[]> {
  const out: InstanceRecord[] = [];
  const jobs: { study: Study; f: BuiltField }[] = [];
  for (const study of studies) for (const f of fields) if (f.spec.set === setOf(study)) jobs.push({ study, f });
  for (let k = 0; k < jobs.length; k++) {
    if (k % shard.of !== shard.index) continue;
    const { study, f } = jobs[k];
    const cells = gridFor(study, f.inv);
    const r = await runField(study, f.spec, f.inv, cells);
    log?.(`  [${shard.index}] ${study} ${f.spec.fieldId}: ${r.records.length} instances, ${r.ms} ms`);
    out.push(...r.records);
  }
  return out;
}

export function assembleDataset(purpose: Purpose, records: readonly InstanceRecord[]): HzkDataset {
  if (purpose === "development" && records.some((r) => r.split === "heldout")) throw new Error("a development dataset carries a held-out instance");
  const comparisons: [string, string][] = [];
  for (const s of STUDIES) for (const a of ATTACKS[s]) comparisons.push([s, a]);
  return {
    schema: HZK_DATASET_SCHEMA,
    purpose,
    heldOutGenerated: purpose === "qualification",
    analysis: {
      seed: HZK_PROTOCOL.analysis.seed, lambda: HZK_PROTOCOL.analysis.lambda, bootstrap: HZK_PROTOCOL.analysis.bootstrap, permutations: HZK_PROTOCOL.analysis.permutations, comparisons,
      informativeness: { minFieldsWithBoth: HZK_PROTOCOL.informativeness.minFieldsWithBoth, minMinorityFraction: HZK_PROTOCOL.informativeness.minMinorityFraction },
    },
    featureSets: FEATURE_SETS,
    instances: records.map((r) => ({
      instanceId: r.instanceId, study: r.study, split: r.split, family: r.family, fieldId: r.fieldId, errorModel: r.errorModel,
      splitClass: r.splitClass, q: r.q, bin: r.bin, binAxis: r.binAxis, stream: r.stream, features: r.features, labels: r.labels,
    })),
  };
}

export { analyseDataset };

/** Success-rate summary per study × attack × error model × bin (development). */
export function successSummary(records: readonly InstanceRecord[]): Record<string, unknown> {
  const out: Record<string, Record<string, { n: number; success: number; rate: number }>> = {};
  for (const r of records) for (const [a, y] of Object.entries(r.labels)) {
    const key = `${r.study}/${a}/${r.errorModel}`;
    const bin = `bin${r.bin}`;
    out[key] ??= {};
    out[key][bin] ??= { n: 0, success: 0, rate: 0 };
    out[key][bin].n++;
    out[key][bin].success += y;
    const all = (out[key].all ??= { n: 0, success: 0, rate: 0 });
    all.n++;
    all.success += y;
  }
  for (const v of Object.values(out)) for (const c of Object.values(v)) c.rate = c.n ? c.success / c.n : 0;
  return out;
}
