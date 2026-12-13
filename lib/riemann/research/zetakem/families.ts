/**
 * The frozen FAMILY GENERATOR (preregistration v1 §2 as amended by v2 §E; protocol record `families`, choices C01–C05).
 *
 * Two field sets: "R" (degree n, studies 1N and 1R) and "M" (base degree d = n/2, study 1M). Deterministic families
 * are written out; random families draw candidates from the named stream
 *     H-CRYPTO-2/v1/families/<set>/<family>/<degree>
 * and PARI decides, in candidate order, irreducibility and non-isomorphism (gp/hzk-families.gp). The HELD-OUT
 * families are generated only when the caller passes `heldOut: true` (the qualification run); a development run never
 * draws a held-out candidate.
 */
import { gpBatch } from "./pari.ts";
import { HZK_PROTOCOL, FROZEN_SEED } from "./protocol.ts";
import { toPari } from "./poly.ts";
import { stream, type Stream } from "./rng.ts";

export type FieldSet = "R" | "M";
export type Split = "development" | "heldout";

export interface FieldSpec {
  fieldId: string;
  set: FieldSet;
  family: string;
  split: Split;
  degree: number;
  /** Coefficients, constant term first; monic. */
  poly: number[];
  rule: string;
  /** For random families: the stream label and the candidate index accepted. */
  draw?: { stream: string; candidate: number };
}

function cyclotomic(m: number): number[] {
  // Φ_m by repeated division of x^m − 1 by Φ_d for d | m, d < m (integer arithmetic, exact for these sizes).
  const polys = new Map<number, number[]>();
  const divExact = (a: number[], b: number[]): number[] => {
    const r = [...a];
    const q = new Array<number>(a.length - b.length + 1).fill(0);
    for (let k = a.length - 1; k >= b.length - 1; k--) {
      const c = r[k] / b[b.length - 1];
      q[k - b.length + 1] = c;
      for (let i = 0; i < b.length; i++) r[k - b.length + 1 + i] -= c * b[i];
    }
    return q;
  };
  for (let d = 1; d <= m; d++) {
    if (m % d) continue;
    let p = new Array<number>(d + 1).fill(0);
    p[0] = -1; p[d] = 1;
    for (let e = 1; e < d; e++) if (d % e === 0) p = divExact(p, polys.get(e)!);
    polys.set(d, p);
  }
  return polys.get(m)!;
}

const mono = (n: number, terms: [number, number][]): number[] => {
  const p = new Array<number>(n + 1).fill(0);
  p[n] = 1;
  for (const [e, c] of terms) p[e] += c;
  return p;
};

function trinomialCandidate(n: number, s: Stream, bound: number): number[] {
  const k = s.int(1, n - 1);
  return mono(n, [[k, s.nonzero(bound)], [0, s.nonzero(bound)]]);
}

function towerCandidate(n: number, k: number, s: Stream, bound: number): number[] {
  const m = n / k;
  const g = new Array<number>(m + 1).fill(0);
  g[m] = 1;
  for (let i = 1; i < m; i++) g[i] = s.int(-bound, bound);
  g[0] = s.nonzero(bound);
  const f = new Array<number>(n + 1).fill(0);
  for (let i = 0; i <= m; i++) f[i * k] = g[i];
  return f;
}

function pentanomialCandidate(n: number, s: Stream, bound: number): number[] {
  const exps = new Set<number>();
  while (exps.size < 3) exps.add(s.int(1, n - 1));
  const [i, j, k] = [...exps].sort((a, b) => b - a);
  return mono(n, [[i, s.nonzero(bound)], [j, s.nonzero(bound)], [k, s.nonzero(bound)], [0, s.nonzero(bound)]]);
}

interface RandomFamily { family: string; degree: number; count: number; rule: string; draw: (s: Stream) => number[] }

async function selectRandom(set: FieldSet, split: Split, rf: RandomFamily, existing: FieldSpec[]): Promise<FieldSpec[]> {
  const label = [FROZEN_SEED, "families", set, rf.family, rf.degree].join("/");
  const s = stream(label);
  const accepted: FieldSpec[] = [];
  const max = HZK_PROTOCOL.families.maxCandidates;
  const block = 120;
  let drawn = 0;
  while (accepted.length < rf.count) {
    if (drawn >= max) throw new Error(`${set}/${rf.family}/${rf.degree}: fewer than ${rf.count} acceptable fields in ${max} candidates`);
    const cands = Array.from({ length: block }, () => rf.draw(s));
    const prior = [...existing, ...accepted].filter((f) => f.degree === rf.degree).map((f) => toPari(f.poly));
    const [res] = await gpBatch(["hzk-common.gp", "hzk-families.gp"],
      [`hzkSelect("${rf.family}", [${cands.map((c) => toPari(c)).join(",")}], [${prior.join(",")}], ${rf.count - accepted.length})`],
      { timeoutMs: 600_000 });
    for (const idx of (res.accepted as number[])) {
      accepted.push({
        fieldId: `${set}-${rf.family}-${rf.degree}-${String(accepted.length).padStart(2, "0")}`,
        set, family: rf.family, split, degree: rf.degree, poly: cands[idx], rule: rf.rule,
        draw: { stream: label, candidate: drawn + idx },
      });
    }
    drawn += block;
  }
  return accepted;
}

function fixed(set: FieldSet, family: string, split: Split, tag: string, poly: number[], rule: string): FieldSpec {
  return { fieldId: `${set}-${family}-${tag}`, set, family, split, degree: poly.length - 1, poly, rule };
}

/** The development fields of a field set, in the frozen order D1, D2, D3, D4 (per degree), D5 (per degree). */
export async function developmentFields(set: FieldSet): Promise<FieldSpec[]> {
  const F = HZK_PROTOCOL.families;
  const D = F.development;
  const out: FieldSpec[] = [];
  const degrees = set === "R" ? F.degrees : F.moduleDegrees;
  for (const n of set === "R" ? D.D1.n1R : D.D1.n1M) out.push(fixed(set, "D1", "development", `x${n}p1`, mono(n, [[0, 1]]), D.D1.rule));
  for (const p of set === "R" ? D.D2.p1R : D.D2.p1M) out.push(fixed(set, "D2", "development", `phi${p}`, cyclotomic(p), D.D2.rule));
  for (const p of set === "R" ? D.D3.p1R : D.D3.p1M) out.push(fixed(set, "D3", "development", `x${p}mxm1`, mono(p, [[1, -1], [0, -1]]), D.D3.rule));
  for (const n of degrees) {
    out.push(...await selectRandom(set, "development", { family: "D4", degree: n, count: D.D4.perDegree, rule: D.D4.rule, draw: (s) => trinomialCandidate(n, s, D.D4.coefficientBound) }, out));
  }
  for (const n of degrees) {
    out.push(...await selectRandom(set, "development", { family: "D5", degree: n, count: D.D5.perDegree, rule: D.D5.rule, draw: (s) => towerCandidate(n, 2, s, D.D5.coefficientBound) }, out));
  }
  return out;
}

/**
 * The HELD-OUT fields. Only the qualification run may call this (the dataset writer refuses otherwise). Random
 * held-out candidates isomorphic to any development field are rejected by the generation rule; the caller then runs
 * the full pairwise check (v2 §E.1) and refuses to qualify on any isomorphic pair.
 */
export async function heldOutFields(set: FieldSet, development: readonly FieldSpec[], authorisation: { purpose: "qualification" }): Promise<FieldSpec[]> {
  if (authorisation?.purpose !== "qualification") throw new Error("held-out families are generated by the qualification run only");
  const F = HZK_PROTOCOL.families;
  const H = F.heldOut;
  const out: FieldSpec[] = [];
  const mTable = (set === "R" ? H.H1.m1R : H.H1.m1M) as Record<number, readonly number[]>;
  for (const d of Object.keys(mTable).map(Number).sort((a, b) => a - b)) {
    for (const m of mTable[d]) out.push(fixed(set, "H1", "heldout", `phi${m}`, cyclotomic(m), H.H1.rule));
  }
  const degrees = set === "R" ? F.degrees : F.moduleDegrees;
  for (const n of degrees) {
    out.push(...await selectRandom(set, "heldout", { family: "H2", degree: n, count: H.H2.perDegree, rule: H.H2.rule, draw: (s) => pentanomialCandidate(n, s, H.H2.coefficientBound) }, [...development, ...out]));
  }
  const towerDegree = set === "R" ? H.H3.towerDegree1R : H.H3.towerDegree1M;
  out.push(...await selectRandom(set, "heldout", { family: "H3", degree: towerDegree, count: H.H3.towers, rule: H.H3.rule, draw: (s) => towerCandidate(towerDegree, 3, s, 3) }, [...development, ...out]));
  for (const c of H.H3.pureC) out.push(fixed(set, "H3", "heldout", `x${towerDegree}m${c}`, mono(towerDegree, [[0, -c]]), H.H3.rule));
  return out;
}

/** v2 §E.1: nfisisom on every equal-degree (held-out, development) pair; v2 §E.3: the largest shared subfield. */
export async function heldOutIndependence(heldOut: readonly FieldSpec[], development: readonly FieldSpec[]): Promise<{
  pairsByDiscriminant: number; pairsByNfisisom: number; isomorphic: [string, string][]; sharedSubfield: Record<string, number>;
}> {
  const [cross] = await gpBatch(["hzk-common.gp", "hzk-families.gp"],
    [`hzkCrossIsomorphism("cross", [${heldOut.map((f) => toPari(f.poly)).join(",")}], [${development.map((f) => toPari(f.poly)).join(",")}])`]);
  const iso = (cross.isomorphic as [number, number][]).map(([i, j]) => [heldOut[i].fieldId, development[j].fieldId] as [string, string]);
  const shared: Record<string, number> = {};
  const devList = `[${development.map((f) => toPari(f.poly)).join(",")}]`;
  const res = await gpBatch(["hzk-common.gp", "hzk-families.gp"], heldOut.map((f) => `hzkSharedSubfield("${f.fieldId}", ${toPari(f.poly)}, ${devList})`));
  for (const r of res) shared[String(r.tag)] = Number(r.largestSharedSubfieldDegree);
  return { pairsByDiscriminant: Number(cross.pairsByDiscriminant), pairsByNfisisom: Number(cross.pairsByNfisisom), isomorphic: iso, sharedSubfield: shared };
}

export { cyclotomic };
