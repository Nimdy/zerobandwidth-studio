/**
 * H-GAP-1 (P08 follow-on): primes in short intervals under RH.
 *
 * CANDIDATE windows: W(x) = (22/25)·√x·log x (Carneiro–Milinovich–Soundararajan, Theorem 5: for x ≥ 4 a prime lies in
 * [x, x + W(x)]), and h_S(x), derived here from the catalog's strict Schoenfeld bound (bounds.ts,
 * schoenfeldDerivedWindow: a prime lies in (x, x + h_S(x)]).
 * CONTROL: the plain next-prime search with exact primality, whose distance g(x) is the truth.
 *
 * COVERAGE checks the window claim for EVERY real x in a range: for consecutive primes p < p′ and real x ∈ (p, p′],
 * the least prime ≥ x is p′ and p′ − x < p′ − p, while W is increasing (W′ > 0 for x ≥ 1), so p′ − p ≤ W(p) covers the
 * whole block; at x = p the distance is 0. The first block starts at the range's lower end instead of a prime.
 * Per block a monotone pre-check (gap ≤ ⌊lower(W(block start))⌋) certifies most pairs; any other pair is compared at
 * its own start.
 */
import { segmentedPrimes } from "../arith/psi.ts";
import { cmsWindow, compareWithBound, floorOfLower, schoenfeldDerivedWindow } from "./bounds.ts";
import {
  ExactPrimes, GroupAccumulator, budgetHit, decadeLabel, emptyVerdicts, hypothesisResultOf, isFailure, newControl, nowNs, since, worstOf,
  type ConsequenceSplit, type ConsequenceSummary, type ConsequenceTrial, type InstanceVerdict, type RunControl,
} from "./common.ts";
import { H_GAP_1_PROTOCOL, frozenScope, gapDevelopmentCheckpoints, gapHeldOutSample, logBlockEdges, type ConsequenceScope } from "./protocol.ts";

const P = H_GAP_1_PROTOCOL;
const W = (x: number, prec: number) => cmsWindow(x, prec, P.windowNumerator, P.windowDenominator);
const wApprox = (x: number) => (P.windowNumerator / P.windowDenominator) * Math.sqrt(x) * Math.log(x);

/** Calls onPrime for every prime in [lo, hi] (lo ≥ 2), ascending, by a segmented sieve with base primes from `exact`. */
export function primesInRange(lo: number, hi: number, exact: ExactPrimes, onPrime: (p: number) => void, shouldStop?: () => boolean): boolean {
  const SEG = 1 << 20;
  const root = Math.floor(Math.sqrt(hi)) + 1;
  if (root > exact.limit) throw new RangeError("range beyond the exact base primes");
  const seg = new Uint8Array(SEG);
  for (let s = Math.max(2, lo); s <= hi; s += SEG) {
    if (shouldStop && shouldStop()) return false;
    const e = Math.min(hi, s + SEG - 1);
    const len = e - s + 1;
    seg.fill(1, 0, len);
    for (let i = 0; i < exact.primes.length; i++) {
      const p = exact.primes[i];
      if (p * p > e) break;
      let start = Math.max(p * p, Math.ceil(s / p) * p);
      for (let j = start - s; j < len; j += p) seg[j] = 0;
    }
    for (let i = 0; i < len; i++) if (seg[i]) onPrime(s + i);
  }
  return true;
}

interface CoverageArgs {
  from: number;
  to: number;
  /** Block edges over [from, to]. */
  edges: number[];
  groupOf: (blockStart: number) => string;
  primes: (onPrime: (p: number) => void, shouldStop: () => boolean) => void;
}

interface Totals { searchNs: number; boundNs: number; steps: number }

function runCoverage(c: CoverageArgs, ctx: {
  split: ConsequenceSplit; control: RunControl; groups: GroupAccumulator; verdicts: Record<string, number>; totals: Totals;
  emit: (t: ConsequenceTrial) => void; fail: (group: string, at: string, v: InstanceVerdict) => void; failed: () => boolean;
}): number {
  const ladder = P.precisionBits;
  const nBlocks = Math.max(1, c.edges.length - 1);
  type Block = { v: Record<string, number>; pairs: number; maxGap: number; maxGapAt: number; maxRatio: number; maxRatioAt: number; ratioSum: number; cramerMax: number; boundNs: number; floor: number };
  const blocks: Block[] = [];
  const t0 = nowNs();
  for (let b = 0; b < nBlocks; b++) {
    const tb = nowNs();
    const floor = Number(floorOfLower(W(c.edges[b], ladder[0])));
    blocks.push({ v: emptyVerdicts(), pairs: 0, maxGap: 0, maxGapAt: 0, maxRatio: -1, maxRatioAt: 0, ratioSum: 0, cramerMax: -1, boundNs: since(tb), floor });
  }
  let prev: number | null = null;
  let block = 0;
  let instances = 0;
  let done = false;
  c.primes((p) => {
    if (done || ctx.failed()) return;
    if (p <= c.from) { prev = p; return; }
    // The first block starts at the range's lower end when no prime at or below it was seen.
    const a: number = prev === null ? c.from : Math.max(prev, c.from);
    prev = p;
    if (a > c.to) { done = true; return; }
    while (block + 1 < nBlocks && a >= c.edges[block + 1]) block++;
    const B = blocks[block];
    const gap = p - a;
    let verdict: InstanceVerdict;
    if (gap <= B.floor && a >= c.edges[block]) verdict = "within_bound";
    else {
      const t1 = nowNs();
      verdict = compareWithBound(gap, (prec) => W(a, prec), false, ladder).verdict;
      B.boundNs += since(t1);
    }
    B.v[verdict]++;
    B.pairs++;
    instances++;
    const ratio = gap / wApprox(a);
    B.ratioSum += ratio;
    if (gap > B.maxGap) { B.maxGap = gap; B.maxGapAt = a; }
    if (ratio > B.maxRatio) { B.maxRatio = ratio; B.maxRatioAt = a; }
    const cr = gap / Math.pow(Math.log(a), 2);
    if (cr > B.cramerMax) B.cramerMax = cr;
    if (isFailure(verdict)) ctx.fail(c.groupOf(c.edges[block]), `pair (${a}, ${p}]`, verdict);
  }, () => budgetHit(ctx.control) || ctx.failed() || done);
  const searchNs = since(t0);
  for (let b = 0; b < nBlocks; b++) {
    const B = blocks[b];
    if (B.pairs === 0) continue;
    const group = c.groupOf(c.edges[b]);
    for (const k of Object.keys(B.v)) ctx.verdicts[k] += B.v[k];
    const share = Math.round(searchNs / nBlocks);
    ctx.totals.boundNs += B.boundNs;
    ctx.groups.add(group, { verdicts: B.v, instances: B.pairs, observed: B.maxGap, observedAt: `x just above ${B.maxGapAt}`, ratio: B.maxRatio, ratioSum: B.ratioSum, ratioCount: B.pairs, ratioAt: `x just above ${B.maxRatioAt}`, controlRatio: null, steps: 0, searchNs: 0, boundNs: B.boundNs });
    ctx.emit({
      schema: "riemann-conseq-trial/v1", hypothesisId: "H-GAP-1", protocolId: P.protocolId, split: ctx.split, unit: "block", group, index: 0,
      input: { from: c.edges[b], to: c.edges[Math.min(b + 1, c.edges.length - 1)], lastBlock: b === nBlocks - 1, consecutivePrimePairs: B.pairs },
      correctness: { verdicts: B.v, worst: worstOf(B.v), detail: { check: "p′ − p ≤ W(p) for every consecutive pair, covering every real x in the block" } },
      observed: { maxGap: B.maxGap, maxGapAfter: B.maxGapAt },
      bounds: { blockFloorOfWindow: B.floor, maxRatioApprox: B.maxRatio, maxRatioAfter: B.maxRatioAt, maxCramerRatioApprox: B.cramerMax },
      cost: { boundNs: B.boundNs, sieveNsShare: share },
    });
  }
  ctx.totals.searchNs += searchNs;
  return instances;
}

export interface GapExperimentArgs {
  split: ConsequenceSplit;
  scope?: ConsequenceScope;
  deadlineNs?: bigint | null;
  maxRssBytes?: number | null;
  onTrial?: (trial: ConsequenceTrial) => void;
}

export function runGapExperiment(args: GapExperimentArgs): ConsequenceSummary {
  const frozen = frozenScope("H-GAP-1", args.split);
  const scope = args.scope ?? frozen;
  const isFrozen = scope.exhaustiveLimit === frozen.exhaustiveLimit && scope.samplesPerGroup === frozen.samplesPerGroup;
  const control = newControl(args.deadlineNs, args.maxRssBytes);
  const ladder = P.precisionBits;
  const exact = new ExactPrimes(10_001_000);
  const groups = new GroupAccumulator();
  const verdicts = emptyVerdicts();
  const totals: Totals = { searchNs: 0, boundNs: 0, steps: 0 };
  let firstFailure: ConsequenceSummary["firstFailure"] = null;
  let trials = 0;
  let instances = 0;
  const emit = (t: ConsequenceTrial) => { args.onTrial?.({ ...t, index: trials }); trials++; };
  const fail = (group: string, at: string, v: InstanceVerdict) => { if (!firstFailure) firstFailure = { group, at, verdict: v }; };
  const ctx = { split: args.split, control, groups, verdicts, totals, emit, fail, failed: () => firstFailure !== null };

  // ── coverage ─────────────────────────────────────────────────────────────────────────────────────────────────
  if (args.split === "development" && scope.exhaustiveLimit >= P.xMin + 1) {
    const to = scope.exhaustiveLimit;
    instances += runCoverage({
      from: P.xMin, to, edges: logBlockEdges(P.xMin, to, P.coverageBlocksPerDecade), groupOf: (s) => `coverage ${decadeLabel(s)}`,
      primes: (onPrime, stop) => { segmentedPrimes(to + 2_000, 1 << 18, onPrime, stop); },
    }, ctx);
  } else if (args.split === "held-out" && scope.exhaustiveLimit >= 1) {
    const from = P.heldOutCoverageFrom;
    const to = from + scope.exhaustiveLimit;
    const step = Math.max(1, Math.ceil(scope.exhaustiveLimit / P.heldOutCoverageBlocks));
    const edges: number[] = [];
    for (let e = from; e < to; e += step) edges.push(e);
    edges.push(to);
    instances += runCoverage({
      from, to, edges, groupOf: () => `coverage (10^12, 10^12 + ${scope.exhaustiveLimit}]`,
      primes: (onPrime, stop) => { primesInRange(from + 1, to + 5_000, exact, onPrime, stop); },
    }, ctx);
  }

  // ── checkpoints ──────────────────────────────────────────────────────────────────────────────────────────────
  const points = args.split === "development" ? gapDevelopmentCheckpoints().slice(0, scope.samplesPerGroup) : gapHeldOutSample(scope.samplesPerGroup);
  for (const x of points) {
    if (firstFailure || budgetHit(control)) break;
    const group = `${args.split === "development" ? "checkpoints" : "sample"} ${decadeLabel(x)}`;
    const ts = nowNs();
    const next = exact.nextPrimeAtLeast(x);
    const searchNs = since(ts);
    const g = next.p - x;
    const tb = nowNs();
    const cms = compareWithBound(g, (prec) => W(x, prec), false, ladder);
    const boundNs = since(tb);
    let derived: { h: number; iterations: number; powers: number; gStrict: number; verdict: InstanceVerdict; ns: number } | null = null;
    if (x >= P.derivedFrom) {
      const td = nowNs();
      const d = schoenfeldDerivedWindow(x);
      const ns = since(td);
      const gStrict = next.p > x ? g : exact.nextPrimeAtLeast(x + 1).p - x;
      derived = { ...d, gStrict, verdict: gStrict <= d.h ? "within_bound" : "bound_violated", ns };
    }
    const v = emptyVerdicts();
    v[cms.verdict]++;
    const worst = derived && isFailure(derived.verdict) ? derived.verdict : cms.verdict;
    verdicts[worst]++;
    instances++;
    const ratio = g / cms.boundApprox;
    const controlRatio = derived ? derived.gStrict / derived.h : null;
    totals.searchNs += searchNs;
    totals.boundNs += boundNs;
    totals.steps += next.examined;
    const vv = emptyVerdicts();
    vv[worst]++;
    groups.add(group, { verdicts: vv, instances: 1, observed: g, observedAt: `x = ${x}`, ratio, ratioSum: ratio, ratioCount: 1, ratioAt: `x = ${x}`, controlRatio, steps: next.examined, searchNs, boundNs });
    emit({
      schema: "riemann-conseq-trial/v1", hypothesisId: "H-GAP-1", protocolId: P.protocolId, split: args.split, unit: "instance", group, index: 0,
      input: { x },
      correctness: { verdicts: vv, worst, detail: { cms: cms.verdict, cmsPrecisionBits: cms.prec, derived: derived ? derived.verdict : "out_of_scope" } },
      observed: { nextPrime: next.p, gap: g, integersExamined: next.examined, gapStrict: derived ? derived.gStrict : null },
      bounds: {
        cmsWindow: cms.bound, ratioApprox: ratio,
        derivedWindow: derived ? derived.h : null, derivedIterations: derived ? derived.iterations : null, derivedPerfectPowers: derived ? derived.powers : null,
        derivedRatioApprox: controlRatio, cramerScaleApprox: Math.pow(Math.log(x), 2),
      },
      cost: { searchNs, boundNs, derivedNs: derived ? derived.ns : 0 },
    });
    if (isFailure(worst)) fail(group, `x = ${x}`, worst);
  }

  const stoppedBy: ConsequenceSummary["stoppedBy"] = firstFailure ? "first_failure" : control.stoppedBy;
  return {
    protocolId: P.protocolId, hypothesisId: "H-GAP-1", split: args.split, scope,
    observedLabel: "distance g(x) to the next prime", boundLabel: "W(x) = (22/25)·√x·log x (CMS Thm 5, RH)", controlBoundLabel: "h_S(x), derived here from the strict Schoenfeld bound",
    trialsRun: trials, instances, verdicts, firstFailure, stoppedBy,
    hypothesisResult: hypothesisResultOf(args.split, isFrozen, stoppedBy, verdicts),
    groups: groups.groups(),
    cost: {
      searchNs: totals.searchNs, boundNs: totals.boundNs, searchSteps: totals.steps,
      note: "The next-prime search stops at the first prime with or without a window; a window adds its enclosure time and a proved worst case. Coverage search time is the sieve's.",
    },
    peakRssBytes: control.peakRss,
  };
}
