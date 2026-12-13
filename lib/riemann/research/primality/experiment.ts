/**
 * The finite H-PRIM-1 experiment (P08): stratified bit-length bands × input classes; every trial establishes the
 * TRUTH independently where it can (trial division, Pocklington certificate, explicit factorization, a strong
 * witness, or the range-proven sets), runs the four methods at their own assurance levels, records correctness
 * first and cost second, and stops at the first disagreement (frozen stopping rule) or at budget.
 */
import { H_PRIM_1_PROTOCOL, bandWindow, type PrimalityClass } from "./protocol.ts";
import { SplitMix64, TWO, ZERO, bitLen, decompose, newCounter, strongProbablePrime } from "./modular.ts";
import {
  RANGE_PROVEN_LIMIT,
  RANGE_PROVEN_TIERS,
  exactReference,
  millerBach,
  probabilistic,
  rangeProven,
  smallestFactorTrial,
  type MethodId,
  type PrimalityResult,
} from "./methods.ts";
import { certifiedPrime, chernickCarmichael, findStrongWitness, korselt, specialStrongPseudoprimes, verifyPocklington } from "./certificates.ts";

export type PrimSplit = "development" | "held-out";
export type TruthValue = "prime" | "composite" | "unknown";

export interface Truth {
  value: TruthValue;
  basis: string;
  ns: number;
}

export interface PrimTrial {
  schema: "riemann-prim-trial/v1";
  hypothesisId: "H-PRIM-1";
  protocolId: string;
  split: PrimSplit;
  band: number;
  class: PrimalityClass;
  index: number;
  bitLength: number;
  n: string;
  correctness: { truth: Truth; outcome: "pass" | "fail" | "agreement-only"; failures: string[] };
  methods: Record<MethodId, Omit<PrimalityResult, "method" | "detail"> & { detail: Record<string, unknown> }>;
  generation: { family: string; note: string | null };
}

export interface PrimExperimentArgs {
  split: PrimSplit;
  bands: readonly number[];
  classes?: readonly PrimalityClass[];
  perClassPerBand: number;
  seed: string;
  probabilisticRounds?: number;
  exactTrialLimitBits?: number;
  deadlineNs?: bigint | null;
  maxRssBytes?: number | null;
  onTrial?: (t: PrimTrial) => void;
}

export interface CellStats {
  band: number;
  class: PrimalityClass;
  trials: number;
  familyAvailable: number | null;
  byMethod: Record<string, { answered: number; correct: number; incorrect: number; refused: number; agreementOnly: number; medianTimeNs: number | null; medianModmul: number | null; meanBases: number | null; maxTimeNs: number | null }>;
  truthBasis: Record<string, number>;
}

export interface PrimSummary {
  protocolId: string;
  split: PrimSplit;
  trialsRun: number;
  failures: number;
  stoppedBy: "completed" | "first_disagreement" | "wall_budget" | "rss_budget";
  firstFailure: { band: number; class: string; n: string; failures: string[] } | null;
  cells: CellStats[];
  peakRssBytes: number;
}

const METHOD_ORDER: readonly MethodId[] = ["exact-reference", "range-proven", "probabilistic", "miller-bach"];

interface Candidate {
  n: bigint;
  family: string;
  truth: () => Truth;
  note?: string | null;
}

const hr = () => process.hrtime.bigint();
function timed(fn: () => Omit<Truth, "ns">): Truth {
  const t0 = hr();
  const r = fn();
  return { ...r, ns: Number(hr() - t0) };
}

function sample<T>(items: readonly T[], k: number, rng: SplitMix64): T[] {
  const pool = [...items];
  const out: T[] = [];
  while (out.length < k && pool.length > 0) {
    const i = Number(rng.range(ZERO, BigInt(pool.length - 1)));
    out.push(pool[i]);
    pool.splice(i, 1);
  }
  return out;
}

/** Smallest-prime-factor table up to 2^bits (0 = prime or < 2). */
function spfTable(maxN: number): Int32Array {
  const spf = new Int32Array(maxN + 1);
  for (let i = 2; i * i <= maxN; i++) {
    if (spf[i] !== 0) continue;
    for (let j = i * i; j <= maxN; j += i) if (spf[j] === 0) spf[j] = i;
  }
  return spf;
}

function factorWithSpf(n: number, spf: Int32Array): number[] {
  const out: number[] = [];
  while (n > 1) {
    const p = spf[n] === 0 ? n : spf[n];
    out.push(p);
    n = n / p;
  }
  return out;
}

/** Truth for an arbitrary n: exact below the trial limit, then a witness, then the proven range, else unknown. */
function genericTruth(n: bigint, trialBits: number): Omit<Truth, "ns"> {
  if (n < BigInt(2) ** BigInt(trialBits)) {
    const f = smallestFactorTrial(Number(n)).factor;
    return f === Number(n) ? { value: "prime", basis: "trial-division" } : { value: "composite", basis: `trial-division:factor=${f}` };
  }
  const w = findStrongWitness(n, H_PRIM_1_PROTOCOL.witnessSearchMaxBase);
  if (w !== null) return { value: "composite", basis: `strong-witness:base=${w}` };
  if (n < RANGE_PROVEN_LIMIT) {
    const r = rangeProven(n);
    return { value: r.verdict === "prime" ? "prime" : "composite", basis: "range-proven" };
  }
  return { value: "unknown", basis: "none: passes bases 2..64, above the proven range, no certificate" };
}

export function runPrimalityExperiment(args: PrimExperimentArgs): PrimSummary {
  const P = H_PRIM_1_PROTOCOL;
  const classes = args.classes ?? P.classes;
  const rounds = args.probabilisticRounds ?? P.probabilisticRounds;
  const trialBits = args.exactTrialLimitBits ?? P.exactTrialLimitBits;
  const deadline = args.deadlineNs ?? null;
  const maxRss = args.maxRssBytes ?? null;
  let peakRss = process.memoryUsage().rss;
  let stoppedBy: PrimSummary["stoppedBy"] = "completed";
  let firstFailure: PrimSummary["firstFailure"] = null;
  let failures = 0;
  let trialsRun = 0;
  const cells: CellStats[] = [];

  const budgetHit = (): boolean => {
    const rss = process.memoryUsage().rss;
    if (rss > peakRss) peakRss = rss;
    if (maxRss !== null && rss > maxRss) { stoppedBy = "rss_budget"; return true; }
    if (deadline !== null && hr() > deadline) { stoppedBy = "wall_budget"; return true; }
    return false;
  };

  const maxEnum = Math.max(0, ...args.bands.filter((b) => b <= P.enumerateUpToBits));
  const spf = maxEnum > 0 ? spfTable(2 ** maxEnum) : null;
  const special = specialStrongPseudoprimes(Math.max(...args.bands));
  const psiValues = [...new Set(RANGE_PROVEN_TIERS.map((t) => t.psi))].map((s) => ({ n: BigInt(s), label: `psi_k=${s}` }));

  const candidatesFor = (band: number, cls: PrimalityClass, rng: SplitMix64): { list: Candidate[]; available: number | null } => {
    const k = args.perClassPerBand;
    const lo = 2 ** (band - 1);
    const hi = 2 ** band;
    const list: Candidate[] = [];
    if (cls === "prime") {
      for (let i = 0; i < k; i++) {
        const { p, certificate } = certifiedPrime(band, rng);
        list.push({
          n: p,
          family: certificate === "trial-division" ? "random prime (trial division)" : "Maurer-style prime with Pocklington certificate",
          note: certificate === "trial-division" ? null : "not uniform over primes: n − 1 has a known prime factor q > √n",
          truth: () => timed(() => certificate === "trial-division"
            ? { value: smallestFactorTrial(Number(p)).factor === Number(p) ? "prime" : "composite", basis: "trial-division" }
            : { value: verifyPocklington(certificate) ? "prime" : "unknown", basis: "pocklington-certificate" }),
        });
      }
      return { list, available: null };
    }
    if (cls === "random-odd") {
      for (let i = 0; i < k; i++) {
        const n = rng.oddWithBits(band);
        list.push({ n, family: "uniform odd with exact bit length", truth: () => timed(() => genericTruth(n, trialBits)) });
      }
      return { list, available: null };
    }
    if (cls === "semiprime") {
      for (let i = 0; i < k; i++) {
        for (let attempt = 0; attempt < 1000; attempt++) {
          const a = certifiedPrime(Math.ceil(band / 2), rng).p;
          const b = certifiedPrime(Math.floor(band / 2), rng).p;
          const n = a * b;
          if (bitLen(n) !== band || a === b) continue;
          list.push({ n, family: "product of two certified primes", truth: () => timed(() => ({ value: "composite", basis: `factorization:${a}*${b}` })) });
          break;
        }
      }
      return { list, available: null };
    }
    if (cls === "carmichael") {
      if (spf && band <= P.enumerateUpToBits) {
        const all: Array<{ n: number; fs: number[] }> = [];
        for (let n = lo + 1; n < hi; n += 2) {
          if (spf[n] === 0) continue;
          const fs = factorWithSpf(n, spf);
          if (fs.length < 3) continue;
          if (korselt(BigInt(n), fs.map((f) => BigInt(f)))) all.push({ n, fs });
        }
        for (const c of sample(all, k, rng)) {
          list.push({ n: BigInt(c.n), family: "Carmichael (exhaustive band enumeration, Korselt on the exact factorization)", truth: () => timed(() => ({ value: "composite", basis: `factorization:${c.fs.join("*")}` })) });
        }
        return { list, available: all.length };
      }
      const seen = new Set<string>();
      for (let i = 0; i < k; i++) {
        const c = chernickCarmichael(band, rng);
        if (!c) break;
        if (seen.has(c.n.toString())) continue;
        seen.add(c.n.toString());
        list.push({
          n: c.n,
          family: "Chernick Carmichael (6k+1)(12k+1)(18k+1)",
          note: `factor primality via ${c.factorBasis}`,
          truth: () => timed(() => ({ value: "composite", basis: `factorization:${c.factors.join("*")}` })),
        });
      }
      return { list, available: null };
    }
    // spsp2
    if (spf && band <= P.enumerateUpToBits) {
      const all: number[] = [];
      const ctr = newCounter();
      for (let n = lo + 1; n < hi; n += 2) {
        if (spf[n] === 0) continue;
        if (strongProbablePrime(decompose(BigInt(n)), TWO, ctr)) all.push(n);
      }
      for (const n of sample(all, k, rng)) {
        list.push({ n: BigInt(n), family: "base-2 strong pseudoprime (exhaustive band enumeration)", truth: () => timed(() => ({ value: "composite", basis: `factorization:${factorWithSpf(n, spf).join("*")}` })) });
      }
      return { list, available: all.length };
    }
    const win = bandWindow(band);
    const pool = [...special, ...psiValues].filter((s) => {
      const b = bitLen(s.n);
      return b > win.loExclusive && b <= win.hi && strongProbablePrime(decompose(s.n), TWO, newCounter());
    });
    for (const s of sample(pool, k, rng)) {
      list.push({
        n: s.n,
        family: `special base-2 strong pseudoprime ${s.label}`,
        note: `bit-length window (${win.loExclusive}, ${win.hi}]`,
        truth: () => timed(() => {
          const w = findStrongWitness(s.n, 400);
          return w === null ? { value: "unknown", basis: "no witness found below 400" } : { value: "composite", basis: `strong-witness:base=${w}` };
        }),
      });
    }
    return { list, available: pool.length };
  };

  let stop = false;
  for (const band of args.bands) {
    for (const cls of classes) {
      if (stop || budgetHit()) { stop = true; break; }
      const rng = new SplitMix64(`${args.seed}|${args.split}|${band}|${cls}`);
      const { list, available } = candidatesFor(band, cls, rng);
      const cell: CellStats = { band, class: cls, trials: 0, familyAvailable: available, byMethod: {}, truthBasis: {} };
      cells.push(cell);
      const perMethod: PerMethod = {};
      for (const m of METHOD_ORDER) perMethod[m] = { times: [], modmul: [], bases: [], correct: 0, incorrect: 0, refused: 0, agreementOnly: 0 };
      for (let index = 0; index < list.length; index++) {
        if (budgetHit()) { stop = true; break; }
        const c = list[index];
        const truth = c.truth();
        const results = {
          "exact-reference": exactReference(c.n, { trialLimitBits: trialBits }),
          "range-proven": rangeProven(c.n),
          "probabilistic": probabilistic(c.n, rounds, `${args.seed}|prob`),
          "miller-bach": millerBach(c.n),
        } as Record<MethodId, PrimalityResult>;
        const fails: string[] = [];
        const answered = METHOD_ORDER.filter((m) => results[m].verdict !== "refused");
        if (truth.value !== "unknown") {
          for (const m of answered) if (results[m].verdict !== truth.value) fails.push(`${m} said ${results[m].verdict}, truth ${truth.value} (${truth.basis})`);
        }
        const verdictSet = new Set(answered.map((m) => results[m].verdict));
        if (verdictSet.size > 1) fails.push(`methods disagree: ${answered.map((m) => `${m}=${results[m].verdict}`).join(", ")}`);
        const outcome: PrimTrial["correctness"]["outcome"] = fails.length ? "fail" : truth.value === "unknown" ? "agreement-only" : "pass";
        const methods = {} as PrimTrial["methods"];
        for (const m of METHOD_ORDER) {
          const r = results[m];
          methods[m] = { verdict: r.verdict, assurance: r.assurance, basesTried: r.basesTried, modmulCount: r.modmulCount, timeNs: r.timeNs, witness: r.witness, refusalReason: r.refusalReason, detail: r.detail };
          const st = perMethod[m];
          if (r.verdict === "refused") st.refused++;
          else {
            st.times.push(r.timeNs);
            st.modmul.push(r.modmulCount);
            st.bases.push(r.basesTried);
            if (truth.value === "unknown") st.agreementOnly++;
            else if (r.verdict === truth.value) st.correct++;
            else st.incorrect++;
          }
        }
        const trial: PrimTrial = {
          schema: "riemann-prim-trial/v1",
          hypothesisId: "H-PRIM-1",
          protocolId: P.protocolId,
          split: args.split,
          band,
          class: cls,
          index,
          bitLength: bitLen(c.n),
          n: c.n.toString(),
          correctness: { truth, outcome, failures: fails },
          methods,
          generation: { family: c.family, note: c.note ?? null },
        };
        trialsRun++;
        cell.trials++;
        const basisKey = truth.basis.split(":")[0];
        cell.truthBasis[basisKey] = (cell.truthBasis[basisKey] ?? 0) + 1;
        if (args.onTrial) args.onTrial(trial);
        if (fails.length) {
          failures++;
          firstFailure = { band, class: cls, n: trial.n, failures: fails };
          stoppedBy = "first_disagreement";
          stop = true;
          break;
        }
      }
      finalize(cell, perMethod);
    }
    if (stop) break;
  }
  return { protocolId: P.protocolId, split: args.split, trialsRun, failures, stoppedBy, firstFailure, cells, peakRssBytes: peakRss };
}

function med(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

type PerMethod = Record<string, { times: number[]; modmul: number[]; bases: number[]; correct: number; incorrect: number; refused: number; agreementOnly: number }>;

function finalize(cell: CellStats, perMethod: PerMethod): void {
  for (const [m, s] of Object.entries(perMethod)) {
    cell.byMethod[m] = {
      answered: s.times.length,
      correct: s.correct,
      incorrect: s.incorrect,
      refused: s.refused,
      agreementOnly: s.agreementOnly,
      medianTimeNs: med(s.times),
      medianModmul: med(s.modmul),
      meanBases: s.bases.length ? s.bases.reduce((a, b) => a + b, 0) / s.bases.length : null,
      maxTimeNs: s.times.length ? Math.max(...s.times) : null,
    };
  }
}
