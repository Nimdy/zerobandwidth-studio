/**
 * H-APR-1 (P08 follow-on): the least prime P(a, q) in the progression a (mod q) against the GRH-conditional bound
 * (φ(q)·log q)² of Lamzouri–Li–Soundararajan, Corollary 1.2 (card CARD-LLS-AP).
 *
 * Per modulus q: φ(q) by trial division, the bound enclosed once, then for every residue class in scope the plain
 * progression search a, a + q, … with exact primality (the CONTROL; the bounded CANDIDATE is the same loop stopped at
 * the bound, so both examine the same candidates unless the bound were reached). Each P(a, q) is compared with the
 * bound exactly: a pre-check against ⌊lower(bound)⌋ certifies almost every class, any other class is compared at the
 * ladder's precisions. Bach–Sorenson's 2·(q·log q)², as restated by LLS, is a display ratio only.
 *
 * One trial record per modulus (all its classes aggregated): development every q in [4, 1000]; held-out the frozen
 * sample of moduli in (1000, 10^6].
 */
import { SplitMix64 } from "../primality/modular.ts";
import { aprBound, bachSorensonBound, compareWithBound, floorOfLower } from "./bounds.ts";
import {
  ExactPrimes, GroupAccumulator, budgetHit, emptyVerdicts, gcdNumber, hypothesisResultOf, isFailure, newControl, nowNs, since, totient, worstOf,
  type ConsequenceSplit, type ConsequenceSummary, type ConsequenceTrial, type InstanceVerdict,
} from "./common.ts";
import { H_APR_1_PROTOCOL, aprHeldOutModuli, frozenScope, type ConsequenceScope } from "./protocol.ts";

const P = H_APR_1_PROTOCOL;

/** The reduced residues of q in scope: all when φ(q) ≤ cap, else `cap` distinct ones drawn from the frozen seed. */
export function residuesFor(q: number, phi: number, cap: number, seed: string): number[] {
  if (phi <= cap) {
    const out: number[] = [];
    for (let a = 1; a < q; a++) if (gcdNumber(a, q) === 1) out.push(a);
    return out;
  }
  const rng = new SplitMix64(`${seed}/residues/${q}`);
  const set = new Set<number>();
  while (set.size < cap) {
    const a = Number(rng.range(BigInt(1), BigInt(q - 1)));
    if (gcdNumber(a, q) === 1) set.add(a);
  }
  return [...set].sort((x, y) => x - y);
}

/** The least prime ≡ a (mod q) and the number of progression members examined. */
export function leastPrimeInProgression(a: number, q: number, exact: ExactPrimes): { p: number; examined: number } {
  let n = a;
  let examined = 0;
  for (;;) {
    examined++;
    if (exact.isPrime(n)) return { p: n, examined };
    n += q;
  }
}

function groupOf(q: number): string {
  if (q < 10) return "q 4–9";
  if (q < 100) return "q 10–99";
  if (q < 1000) return "q 100–999";
  if (q < 10_000) return "q 10^3–10^4";
  if (q < 100_000) return "q 10^4–10^5";
  return "q 10^5–10^6";
}

export interface AprExperimentArgs {
  split: ConsequenceSplit;
  scope?: ConsequenceScope;
  deadlineNs?: bigint | null;
  maxRssBytes?: number | null;
  onTrial?: (trial: ConsequenceTrial) => void;
}

export function runAprExperiment(args: AprExperimentArgs): ConsequenceSummary {
  const frozen = frozenScope("H-APR-1", args.split);
  const scope = args.scope ?? frozen;
  const isFrozen = scope.exhaustiveLimit === frozen.exhaustiveLimit && scope.samplesPerGroup === frozen.samplesPerGroup;
  const control = newControl(args.deadlineNs, args.maxRssBytes);
  const ladder = P.precisionBits;
  const exact = new ExactPrimes(10_001_000);
  const groups = new GroupAccumulator();
  const verdicts = emptyVerdicts();
  let firstFailure: ConsequenceSummary["firstFailure"] = null;
  let trials = 0;
  let instances = 0;
  const totals = { searchNs: 0, boundNs: 0, steps: 0 };
  const moduli: number[] = [];
  if (args.split === "development") for (let q = P.qMinExclusive + 1; q <= scope.exhaustiveLimit; q++) moduli.push(q);
  else moduli.push(...aprHeldOutModuli(scope.samplesPerGroup));

  for (const q of moduli) {
    if (firstFailure || budgetHit(control)) break;
    const phi = totient(q);
    const tb = nowNs();
    const bound = aprBound(q, phi, ladder[0]);
    const floor = floorOfLower(bound);
    const bach = bachSorensonBound(q, 64);
    let boundNs = since(tb);
    const boundApprox = Math.pow(phi * Math.log(q), 2);
    const bachApprox = 2 * Math.pow(q * Math.log(q), 2);
    const residues = residuesFor(q, phi, args.split === "development" ? Number.MAX_SAFE_INTEGER : P.residuesPerHeldOutModulus, P.heldOutSeed);
    const v = emptyVerdicts();
    let maxP = 0, maxPAt = 0, maxExamined = 0, examinedSum = 0, ratioSum = 0, searchNs = 0, done = 0;
    let failure: { a: number; verdict: InstanceVerdict } | null = null;
    for (const a of residues) {
      if (budgetHit(control)) break;
      const ts = nowNs();
      const r = leastPrimeInProgression(a, q, exact);
      searchNs += since(ts);
      let verdict: InstanceVerdict;
      if (r.p % q !== a % q) verdict = "method_disagreement";
      else if (BigInt(r.p) <= floor) verdict = "within_bound";
      else {
        const t1 = nowNs();
        verdict = compareWithBound(r.p, (prec) => aprBound(q, phi, prec), false, ladder).verdict;
        boundNs += since(t1);
      }
      v[verdict]++;
      done++;
      examinedSum += r.examined;
      if (r.examined > maxExamined) maxExamined = r.examined;
      if (r.p > maxP) { maxP = r.p; maxPAt = a; }
      ratioSum += r.p / boundApprox;
      if (isFailure(verdict)) { failure = { a, verdict }; break; }
    }
    if (done === 0) break;
    for (const k of Object.keys(v)) verdicts[k] += v[k];
    instances += done;
    totals.searchNs += searchNs;
    totals.boundNs += boundNs;
    totals.steps += examinedSum;
    const group = groupOf(q);
    const maxRatio = maxP / boundApprox;
    const permitted = Math.floor(boundApprox / q);
    groups.add(group, { verdicts: v, instances: done, observed: maxP, observedAt: `q = ${q}, a = ${maxPAt}`, ratio: maxRatio, ratioSum, ratioCount: done, ratioAt: `q = ${q}, a = ${maxPAt}`, controlRatio: maxP / bachApprox, steps: examinedSum, searchNs, boundNs });
    const trial: ConsequenceTrial = {
      schema: "riemann-conseq-trial/v1", hypothesisId: "H-APR-1", protocolId: P.protocolId, split: args.split, unit: "instance", group, index: trials,
      input: { q, phi, residueClasses: done, residuesInScope: residues.length, allResidues: residues.length === phi },
      correctness: { verdicts: v, worst: worstOf(v), detail: { check: "P(a, q) ≡ a (mod q), prime by exact test, certified P(a, q) ≤ (φ(q)·log q)^2", boundFloorOfLower: floor.toString() } },
      observed: { maxLeastPrime: maxP, maxAtResidue: maxPAt, maxCandidatesExamined: maxExamined, meanCandidatesExamined: examinedSum / done },
      bounds: { lls: { lo: String(bound.lo >> BigInt(bound.prec)), hiCeil: String(-((-bound.hi) >> BigInt(bound.prec))) }, maxRatioApprox: maxRatio, candidatesPermittedApprox: permitted, bachSorensonRestated: { loFloor: String(bach.lo >> BigInt(bach.prec)) }, bachSorensonRatioApprox: maxP / bachApprox },
      cost: { searchNs, boundNs },
    };
    args.onTrial?.(trial);
    trials++;
    if (failure) { firstFailure = { group, at: `q = ${q}, a = ${failure.a}`, verdict: failure.verdict }; break; }
  }

  const stoppedBy: ConsequenceSummary["stoppedBy"] = firstFailure ? "first_failure" : control.stoppedBy;
  return {
    protocolId: P.protocolId, hypothesisId: "H-APR-1", split: args.split, scope,
    observedLabel: "least prime P(a, q) in the progression", boundLabel: "(φ(q)·log q)² (LLS Cor. 1.2, GRH)", controlBoundLabel: "2·(q·log q)² (Bach–Sorenson, as restated by LLS; provisional)",
    trialsRun: trials, instances, verdicts, firstFailure, stoppedBy,
    hypothesisResult: hypothesisResultOf(args.split, isFrozen, stoppedBy, verdicts),
    groups: groups.groups(),
    cost: {
      searchNs: totals.searchNs, boundNs: totals.boundNs, searchSteps: totals.steps,
      note: "The progression search stops at its first prime with or without the bound; the bound adds one enclosure per modulus and a proof of where the search must stop. candidatesPermittedApprox shows how far above the examined candidates that guarantee sits.",
    },
    peakRssBytes: control.peakRss,
  };
}
