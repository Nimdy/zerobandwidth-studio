/**
 * Shared machinery of the P08 follow-on experiments (H-NQR-1, H-GAP-1, H-APR-1): the trial and summary shapes, the
 * frozen budget/stopping handling, exact primality, and the per-group accumulators the report and the Compare view
 * read. Correctness fields always come before cost fields.
 */
import { simpleSieve } from "../arith/psi.ts";
import { rangeProven } from "../primality/methods.ts";
import type { BoundVerdict } from "./bounds.ts";
import type { ConsequenceHypothesisId, ConsequenceScope } from "./protocol.ts";

export type ConsequenceSplit = "development" | "held-out";
/** Per-instance verdicts. method_disagreement: two independent exact methods disagreed (always a failure). */
export type InstanceVerdict = BoundVerdict | "method_disagreement";
export const INSTANCE_VERDICTS: readonly InstanceVerdict[] = ["within_bound", "bound_violated", "undecided", "method_disagreement"];

export interface ConsequenceTrial {
  schema: "riemann-conseq-trial/v1";
  hypothesisId: ConsequenceHypothesisId;
  protocolId: string;
  split: ConsequenceSplit;
  /** "instance" (one prime, checkpoint or modulus) or "block" (an aggregated exhaustive range). */
  unit: "instance" | "block";
  group: string;
  index: number;
  input: Record<string, unknown>;
  correctness: { verdicts: Record<string, number>; worst: InstanceVerdict; detail: Record<string, unknown> };
  observed: Record<string, unknown>;
  bounds: Record<string, unknown>;
  cost: Record<string, number>;
}

export interface GroupStats {
  group: string;
  instances: number;
  verdicts: Record<string, number>;
  /** The largest observed stopping value and where (lane-specific meaning, in its `observedLabel`). */
  maxObserved: number | null;
  maxObservedAt: string | null;
  /** DISPLAY ONLY ratios observed / certified bound. */
  maxRatioApprox: number | null;
  maxRatioAt: string | null;
  meanRatioApprox: number | null;
  /** DISPLAY ONLY ratio against the lane's secondary bound (Bach restated, Schoenfeld-derived, Bach–Sorenson). */
  maxControlRatioApprox: number | null;
  searchSteps: number;
  searchNs: number;
  boundNs: number;
}

export interface ConsequenceSummary {
  protocolId: string;
  hypothesisId: ConsequenceHypothesisId;
  split: ConsequenceSplit;
  scope: ConsequenceScope;
  observedLabel: string;
  boundLabel: string;
  controlBoundLabel: string;
  trialsRun: number;
  instances: number;
  verdicts: Record<string, number>;
  firstFailure: { group: string; at: string; verdict: InstanceVerdict } | null;
  stoppedBy: "completed" | "first_failure" | "wall_budget" | "rss_budget";
  /**
   * The frozen verdict word: development decides nothing ("inconclusive"); a qualification run is "supported" only
   * when it completed on the frozen scope (no test budget) with every held-out instance certified within the bound;
   * any certified violation or method disagreement is "not_supported"; anything else is "inconclusive".
   */
  hypothesisResult: "supported" | "not_supported" | "inconclusive";
  groups: GroupStats[];
  cost: { searchNs: number; boundNs: number; searchSteps: number; note: string };
  peakRssBytes: number;
}

export interface RunControl {
  deadlineNs: bigint | null;
  maxRssBytes: number | null;
  peakRss: number;
  stoppedBy: ConsequenceSummary["stoppedBy"];
}

export function newControl(deadlineNs: bigint | null | undefined, maxRssBytes: number | null | undefined): RunControl {
  return { deadlineNs: deadlineNs ?? null, maxRssBytes: maxRssBytes ?? null, peakRss: process.memoryUsage().rss, stoppedBy: "completed" };
}

/** True when the run must stop for budget (records which budget). */
export function budgetHit(c: RunControl): boolean {
  if (c.stoppedBy !== "completed") return true;
  const rss = process.memoryUsage().rss;
  if (rss > c.peakRss) c.peakRss = rss;
  if (c.maxRssBytes !== null && rss > c.maxRssBytes) { c.stoppedBy = "rss_budget"; return true; }
  if (c.deadlineNs !== null && process.hrtime.bigint() > c.deadlineNs) { c.stoppedBy = "wall_budget"; return true; }
  return false;
}

export const nowNs = (): bigint => process.hrtime.bigint();
export const since = (t0: bigint): number => Number(process.hrtime.bigint() - t0);

export function emptyVerdicts(): Record<string, number> {
  return Object.fromEntries(INSTANCE_VERDICTS.map((v) => [v, 0]));
}

export function isFailure(v: InstanceVerdict): boolean {
  return v === "bound_violated" || v === "method_disagreement";
}

/** The worst of a set of verdict counts: a failure beats undecided beats within. */
export function worstOf(verdicts: Record<string, number>): InstanceVerdict {
  if (verdicts.method_disagreement) return "method_disagreement";
  if (verdicts.bound_violated) return "bound_violated";
  if (verdicts.undecided) return "undecided";
  return "within_bound";
}

export class GroupAccumulator {
  private readonly byGroup = new Map<string, GroupStats & { ratioSum: number; ratioCount: number }>();
  add(group: string, item: {
    verdicts: Record<string, number>; instances: number; observed: number; observedAt: string; ratio: number | null; ratioSum: number; ratioCount: number;
    ratioAt: string; controlRatio: number | null; steps: number; searchNs: number; boundNs: number;
  }): void {
    let g = this.byGroup.get(group);
    if (!g) {
      g = { group, instances: 0, verdicts: emptyVerdicts(), maxObserved: null, maxObservedAt: null, maxRatioApprox: null, maxRatioAt: null, meanRatioApprox: null, maxControlRatioApprox: null, searchSteps: 0, searchNs: 0, boundNs: 0, ratioSum: 0, ratioCount: 0 };
      this.byGroup.set(group, g);
    }
    g.instances += item.instances;
    for (const [k, v] of Object.entries(item.verdicts)) g.verdicts[k] = (g.verdicts[k] ?? 0) + v;
    if (g.maxObserved === null || item.observed > g.maxObserved) { g.maxObserved = item.observed; g.maxObservedAt = item.observedAt; }
    if (item.ratio !== null && (g.maxRatioApprox === null || item.ratio > g.maxRatioApprox)) { g.maxRatioApprox = item.ratio; g.maxRatioAt = item.ratioAt; }
    if (item.controlRatio !== null && (g.maxControlRatioApprox === null || item.controlRatio > g.maxControlRatioApprox)) g.maxControlRatioApprox = item.controlRatio;
    g.ratioSum += item.ratioSum;
    g.ratioCount += item.ratioCount;
    g.searchSteps += item.steps;
    g.searchNs += item.searchNs;
    g.boundNs += item.boundNs;
  }
  groups(): GroupStats[] {
    return [...this.byGroup.values()].map(({ ratioSum, ratioCount, ...g }) => ({ ...g, meanRatioApprox: ratioCount ? ratioSum / ratioCount : null }));
  }
}

export function hypothesisResultOf(split: ConsequenceSplit, frozenScope: boolean, stoppedBy: ConsequenceSummary["stoppedBy"], verdicts: Record<string, number>): ConsequenceSummary["hypothesisResult"] {
  if (verdicts.bound_violated || verdicts.method_disagreement) return split === "held-out" ? "not_supported" : "inconclusive";
  if (split !== "held-out" || !frozenScope || stoppedBy !== "completed" || verdicts.undecided) return "inconclusive";
  return (verdicts.within_bound ?? 0) > 0 ? "supported" : "inconclusive";
}

// ── exact primality ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Exact primality for n < limit² by a sieve table below `limit` and trial division by every prime below √n above it.
 * Refuses (throws) outside that domain: nothing here ever guesses.
 */
export class ExactPrimes {
  readonly table: Uint8Array;
  readonly primes: Int32Array;
  readonly limit: number;
  divisions = 0;
  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 100 || limit > 50_000_000) throw new RangeError("table limit 100 – 5·10^7");
    this.limit = limit;
    this.table = simpleSieve(limit);
    let count = 0;
    for (let i = 2; i <= limit; i++) if (this.table[i]) count++;
    this.primes = new Int32Array(count);
    let j = 0;
    for (let i = 2; i <= limit; i++) if (this.table[i]) this.primes[j++] = i;
  }
  isPrime(n: number): boolean {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("exact primality needs a safe nonnegative integer");
    if (n <= this.limit) return this.table[n] === 1;
    const ps = this.primes;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p * p > n) return true;
      this.divisions++;
      if (n % p === 0) return false;
    }
    throw new RangeError(`n = ${n} is beyond the exact domain (table limit ${this.limit})`);
  }
  /** The least prime ≥ n (exact), and how many integers were examined. */
  nextPrimeAtLeast(n: number): { p: number; examined: number } {
    let m = Math.max(2, n);
    let examined = 0;
    for (;;) {
      examined++;
      if (this.isPrime(m)) return { p: m, examined };
      m++;
    }
  }
}

/** Primality of a sampled integer: exact below 2^exactBits (trial division), else the range-proven base sets. */
export function sampledPrimality(n: bigint, exact: ExactPrimes, exactBits: number): { prime: boolean; basis: "exact" | "range-proven" } {
  if (n < BigInt(2) ** BigInt(exactBits)) return { prime: exact.isPrime(Number(n)), basis: "exact" };
  const r = rangeProven(n);
  if (r.verdict === "refused") throw new RangeError("outside the range-proven domain");
  return { prime: r.verdict === "prime", basis: "range-proven" };
}

/** Jacobi symbol (a/n) for odd n > 0 (Number path: only reductions and swaps, exact for safe integers). */
export function jacobiNumber(a: number, n: number): number {
  if (n <= 0 || n % 2 === 0) throw new RangeError("Jacobi symbol needs an odd positive modulus");
  a %= n;
  if (a < 0) a += n;
  let t = 1;
  while (a !== 0) {
    while (a % 2 === 0) {
      a /= 2;
      const r = n % 8;
      if (r === 3 || r === 5) t = -t;
    }
    const tmp = a; a = n; n = tmp;
    if (a % 4 === 3 && n % 4 === 3) t = -t;
    a %= n;
  }
  return n === 1 ? t : 0;
}

const B0 = BigInt(0);
const B1 = BigInt(1);
const B2 = BigInt(2);
const B3 = BigInt(3);
const B4 = BigInt(4);
const B5 = BigInt(5);
const B8 = BigInt(8);

export function jacobiBig(a: bigint, n: bigint): number {
  if (n <= B0 || n % B2 === B0) throw new RangeError("Jacobi symbol needs an odd positive modulus");
  a %= n;
  if (a < B0) a += n;
  let t = 1;
  while (a !== B0) {
    while (a % B2 === B0) {
      a /= B2;
      const r = n % B8;
      if (r === B3 || r === B5) t = -t;
    }
    const tmp = a; a = n; n = tmp;
    if (a % B4 === B3 && n % B4 === B3) t = -t;
    a %= n;
  }
  return n === B1 ? t : 0;
}

export function gcdNumber(a: number, b: number): number {
  while (b) { const t = a % b; a = b; b = t; }
  return a;
}

/** Euler's totient by trial division (q ≤ 2^31 here). */
export function totient(q: number): number {
  let n = q;
  let phi = q;
  for (let p = 2; p * p <= n; p++) {
    if (n % p === 0) {
      while (n % p === 0) n /= p;
      phi -= phi / p;
    }
  }
  if (n > 1) phi -= phi / n;
  return phi;
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function decadeLabel(v: number): string {
  const e = Math.floor(Math.log10(v));
  return `10^${e}–10^${e + 1}`;
}
