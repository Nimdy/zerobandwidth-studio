/**
 * The build-time CONTROLS of preregistration v2 §F (protocol choices C22, C23). A dataset build is VALID only when
 * every one of them behaves as stated; otherwise it is INVALID with the reasons listed.
 *  PC-1  f = x^n + q − 1 (q − 1 squarefree: Eisenstein at every prime of q − 1, so f is irreducible) under E-narrow
 *        is distinguished by A2 — every control instance.
 *  PC-M  the PC-1 polynomial as the base ring of rank-2 Module-LWE under E-narrow is distinguished by A2-M.
 *  PC-2  overstretched NTRU over x^n + 1 at the largest fatigue-ratio bin is broken by A1 (subfield) — every
 *        control instance.
 *  NC-3  E-compliant Ring-LWE is not distinguished by A2 in any family beyond the test's nominal size (C22); every
 *        distinguish is listed as a finding.
 *  NC-N  x^p − x − 1 has no proper subfield, so A1 does not apply (recorded).
 * NC-1, NC-2 and the conditional-permutation null are analysis-level (they need held-out data; C24).
 */
import { chiSquareAttack } from "./chi2.ts";
import { qForFatigueRatio, fatigueRatio } from "./estimators.ts";
import type { FieldInvariants } from "./fields.ts";
import type { FieldSpec } from "./families.ts";
import type { InstanceRecord } from "./instances.ts";
import { gpBatch } from "./pari.ts";
import { invMod, isPrime, mulMod, toPari } from "./poly.ts";
import { FROZEN_SEED, HZK_PROTOCOL } from "./protocol.ts";
import { stream } from "./rng.ts";
import { ntruKey, ntruKeyVariance, sampleError, uniformPoly } from "./samplers.ts";

export interface ControlResult { id: string; pass: boolean; summary: string; detail: Record<string, unknown> }

function squarefree(v: number): boolean {
  for (let p = 2; p * p <= v; p++) if (v % (p * p) === 0) return false;
  return true;
}

/** The PC-1 primes: the first `count` primes q >= 101 with q − 1 squarefree. */
export function pc1Primes(count: number): number[] {
  const out: number[] = [];
  for (let q = 101; out.length < count; q++) if (isPrime(q) && squarefree(q - 1)) out.push(q);
  return out;
}

const sub = (p: number[], q: number) => p.map((v) => ((v % q) + q) % q);

async function narrowEvaluationControl(id: "PC-1" | "PC-M", degrees: readonly number[], components: number): Promise<ControlResult> {
  const C = HZK_PROTOCOL.controls;
  const rows: Record<string, unknown>[] = [];
  const primes = pc1Primes(C.pc1PrimesPerDegree);
  const irr = await gpBatch(["hzk-common.gp", "hzk-families.gp"], degrees.flatMap((n) => primes.map((q) => {
    const f = new Array<number>(n + 1).fill(0); f[n] = 1; f[0] = q - 1;
    return `hzkIrreducible("${n}/${q}", ${toPari(f)})`;
  })));
  let k = 0;
  for (const n of degrees) {
    for (const q of primes) {
      const phi = new Array<number>(n + 1).fill(0); phi[n] = 1; phi[0] = q - 1;
      const irreducible = irr[k++].irreducible === true;
      for (let rep = 0; rep < C.pc1InstancesPerPrime; rep++) {
        const label = [FROZEN_SEED, "control", id, `n${n}`, `q${q}`, `r${rep}`].join("/");
        const geo = { n, tweak: [] as number[][], tweakSingularMax: 1, tweakSingularMin: 1 };
        const sSec = stream(label, "secret");
        const secret = Array.from({ length: components }, () => sub(sampleError("narrow", geo, sSec), q));
        const s = stream(label, "chi2");
        const N = HZK_PROTOCOL.samples.chiSquareSamples;
        const a: number[][][] = Array.from({ length: components }, () => []);
        const b: number[][] = [];
        for (let i = 0; i < N; i++) {
          const ai = Array.from({ length: components }, () => uniformPoly(n, q, s));
          let bi = sub(sampleError("narrow", geo, s), q);
          for (let c = 0; c < components; c++) {
            a[c].push(ai[c]);
            const prod = mulMod(ai[c], secret[c], phi, q);
            bi = bi.map((v, j) => (v + prod[j]) % q);
          }
          b.push(bi);
        }
        const su = stream(label, "uniform");
        const ua = Array.from({ length: components }, () => Array.from({ length: N }, () => uniformPoly(n, q, su)));
        const ub = Array.from({ length: N }, () => uniformPoly(n, q, su));
        const r = chiSquareAttack({ phi, q, a, b, uniformA: ua, uniformB: ub, budgetMs: HZK_PROTOCOL.attacks.budgetMs[components === 1 ? "A2" : "A2M"] });
        rows.push({ n, q, rep, stream: label, irreducible, roots: r.roots, success: r.success, minLogP: r.minLogP, logLevel: r.logBonferroniLevel, uniformRejected: r.uniformRejected, ms: r.ms });
      }
    }
  }
  const broken = rows.filter((r) => r.success === true && r.irreducible === true).length;
  return { id, pass: broken === rows.length && rows.length > 0, summary: `${broken}/${rows.length} distinguished`, detail: { instances: rows } };
}

export const runPc1 = () => narrowEvaluationControl("PC-1", HZK_PROTOCOL.controls.pc1Degrees, 1);
export const runPcM = () => narrowEvaluationControl("PC-M", HZK_PROTOCOL.controls.pcmDegrees, 2);

/** PC-2 on the development x^n + 1 fields (D1 of set R), primes nearest the largest fatigue-ratio bin centre. */
export async function runPc2(d1: readonly { spec: FieldSpec; inv: FieldInvariants }[]): Promise<ControlResult> {
  const C = HZK_PROTOCOL.controls;
  const bins = HZK_PROTOCOL.moduli.fatigueRatioBins;
  const centre = bins[bins.length - 1][0];
  const rows: Record<string, unknown>[] = [];
  for (const n of C.pc2Degrees) {
    const field = d1.find((f) => f.spec.degree === n && f.spec.family === "D1");
    if (!field) return { id: "PC-2", pass: false, summary: `no x^${n}+1 development field`, detail: {} };
    const v = ntruKeyVariance("compliant");
    const target = qForFatigueRatio(centre, n, v);
    const qs = Object.keys(field.inv.survey).map(Number).sort((a, b) => Math.abs(Math.log(a / target)) - Math.abs(Math.log(b / target)) || a - b).slice(0, C.pc2InstancesPerDegree);
    const phi = field.spec.poly;
    const calls: string[] = [];
    const ids: string[] = [];
    for (const q of qs) {
      const label = [FROZEN_SEED, "control", "PC-2", `n${n}`, `q${q}`].join("/");
      const s = stream(label, "keys");
      let f: number[]; let finv: number[] | null; let tries = 0;
      do { f = ntruKey("compliant", n, s); finv = invMod(sub(f, q), phi, q); tries++; } while (!finv && tries < 1000);
      if (!finv) throw new Error(`${label}: no invertible f`);
      const g = ntruKey("compliant", n, s);
      const h = mulMod(sub(g, q), finv, phi, q);
      ids.push(label);
      calls.push(`hzkNtru("${label}", ${toPari(phi)}, ${q}, ${toPari(h)}, ${toPari(f)}, ${toPari(g)}, prep, 1)`);
      rows.push({ n, q, ratio: fatigueRatio(q, n, v), stream: label });
    }
    const out = await gpBatch(["hzk-common.gp", "hzk-attacks.gp"], calls, { setup: `prep = hzkNtruPrepare(${toPari(phi)});` });
    out.forEach((r, i) => Object.assign(rows[rows.length - out.length + i], { A1: r.A1, A1successDegree: Number(r.A1successDegree), A1full: r.A1full, ms: Number(r.A1ms) }));
  }
  const broken = rows.filter((r) => r.A1 === true).length;
  return { id: "PC-2", pass: broken === rows.length && rows.length > 0, summary: `${broken}/${rows.length} broken by A1 at ratio ${centre}`, detail: { instances: rows } };
}

function binomialUpperTail(N: number, p: number, S: number): number {
  // P(Binom(N, p) >= S), exact by summing the lower part in logs.
  if (S <= 0) return 1;
  let below = 0;
  let logTerm = N * Math.log1p(-p);
  for (let k = 0; k < S; k++) {
    below += Math.exp(logTerm);
    logTerm += Math.log(N - k) - Math.log(k + 1) + Math.log(p) - Math.log1p(-p);
  }
  return Math.max(0, 1 - below);
}

/** NC-3 over the 1R records (and, for information, A2-M on 1M's compliant records). */
export function runNc3(records: readonly InstanceRecord[]): ControlResult {
  const level = HZK_PROTOCOL.controls.nc3Level;
  const alpha = HZK_PROTOCOL.attacks.chiSquareAlpha;
  const byFamily: Record<string, { N: number; S: number; upperTailP: number; pass: boolean }> = {};
  const findings: Record<string, unknown>[] = [];
  for (const r of records) {
    if (r.study !== "1R" || r.errorModel !== "compliant") continue;
    const fam = byFamily[r.family] ?? (byFamily[r.family] = { N: 0, S: 0, upperTailP: 1, pass: true });
    fam.N++;
    if (r.labels.A2 === 1) { fam.S++; findings.push({ instanceId: r.instanceId, family: r.family, q: r.q, minLogP: (r.attacks.A2 as Record<string, unknown>).minLogP }); }
  }
  for (const f of Object.values(byFamily)) { f.upperTailP = binomialUpperTail(f.N, alpha, f.S); f.pass = f.upperTailP > level; }
  const info1M = records.filter((r) => r.study === "1M" && r.errorModel === "compliant");
  const pass = Object.values(byFamily).every((f) => f.pass) && Object.keys(byFamily).length > 0;
  return {
    id: "NC-3", pass,
    summary: `${findings.length} E-compliant A2 distinguish(es) over ${Object.values(byFamily).reduce((a, f) => a + f.N, 0)} instances; per-family binomial check ${pass ? "passes" : "FAILS"}`,
    detail: { byFamily, findings, module1MCompliant: { N: info1M.length, S: info1M.filter((r) => r.labels.A2M === 1).length } },
  };
}

export function runNcN(fields: readonly { spec: FieldSpec; inv: FieldInvariants }[], records: readonly InstanceRecord[]): ControlResult {
  const d3 = fields.filter((f) => f.spec.family === "D3");
  const withSub = d3.filter((f) => f.inv.subfieldCount > 0).map((f) => f.spec.fieldId);
  const ran = records.filter((r) => r.study === "1N" && r.family === "D3" && (r.attacks.A1 as Record<string, unknown> | undefined)?.applicable === true).map((r) => r.instanceId);
  const pass = d3.length > 0 && withSub.length === 0 && ran.length === 0;
  return { id: "NC-N", pass, summary: `${d3.length} x^p-x-1 fields, ${withSub.length} with a proper subfield, ${ran.length} A1 runs`, detail: { fields: d3.map((f) => f.spec.fieldId), withSubfield: withSub, a1Ran: ran } };
}

export function verdict(controls: readonly ControlResult[]): { status: "VALID" | "INVALID"; reasons: string[] } {
  const reasons = controls.filter((c) => !c.pass).map((c) => `${c.id}: ${c.summary}`);
  return { status: reasons.length ? "INVALID" : "VALID", reasons };
}
