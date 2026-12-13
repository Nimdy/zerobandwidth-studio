/**
 * H-NQR-1 (P08 follow-on): the least quadratic non-residue n(q) against the GRH-conditional bound (log q)² of
 * Lamzouri–Li–Soundararajan, Corollary 1.1 (card CARD-LLS-NQR).
 *
 * For each prime q: the deterministic search 2, 3, … by Jacobi symbols (the CANDIDATE stops at the bound; the
 * unbounded CONTROL is the same loop without it, so both evaluate the same symbols unless the bound were reached),
 * an independent check of n(q) by Euler's criterion, the certified comparison n(q) < (log q)², a seeded Las Vegas
 * search as a second control on sampled primes, and Bach's 2·(log q)² (as restated by LLS) as a display ratio.
 *
 * Development: every prime 5 ≤ q ≤ 10^7 (reported in log-spaced blocks), plus the 32- and 40-bit samples.
 * Held-out: the 48-, 56- and 64-bit samples. Stopping rule: budget, or the first failure.
 */
import { ONE, SplitMix64, TWO, ZERO, newCounter, powMod, powModNumber } from "../primality/modular.ts";
import { compareWithBound, logSquared, twiceLogSquared, floorOfLower } from "./bounds.ts";
import {
  ExactPrimes, GroupAccumulator, budgetHit, decadeLabel, emptyVerdicts, hypothesisResultOf, isFailure, jacobiBig, jacobiNumber, newControl, nowNs, sampledPrimality, since, worstOf,
  type ConsequenceSplit, type ConsequenceSummary, type ConsequenceTrial, type InstanceVerdict,
} from "./common.ts";
import { H_NQR_1_PROTOCOL, frozenScope, logBlockEdges, type ConsequenceScope } from "./protocol.ts";

const P = H_NQR_1_PROTOCOL;
const NUMBER_EULER_LIMIT = 1 << 26;

export interface NqrResult {
  n: number;
  /** Symbols evaluated by the search (= n − 1). */
  steps: number;
  searchNs: number;
}

/** Least quadratic non-residue of an odd prime q by Jacobi symbols 2, 3, … (unbounded control loop). */
export function leastNonResidue(q: bigint): NqrResult {
  const t0 = nowNs();
  let a = 2;
  if (q <= BigInt(Number.MAX_SAFE_INTEGER)) {
    const qn = Number(q);
    while (jacobiNumber(a, qn) !== -1) a++;
  } else {
    while (jacobiBig(BigInt(a), q) !== -1) a++;
  }
  return { n: a, steps: a - 1, searchNs: since(t0) };
}

/**
 * Bounded search (the candidate): the same symbols, stopping at the largest integer certainly below (log q)². Returns
 * null when the bound was reached without a non-residue (which, given the theorem, would refute the transcription).
 */
export function boundedLeastNonResidue(q: bigint, prec = 64): { n: number | null; steps: number; stop: bigint } {
  const stop = floorOfLower(logSquared(q, prec));
  let steps = 0;
  for (let a = 2; BigInt(a) <= stop; a++) {
    steps++;
    const j = q <= BigInt(Number.MAX_SAFE_INTEGER) ? jacobiNumber(a, Number(q)) : jacobiBig(BigInt(a), q);
    if (j === -1) return { n: a, steps, stop };
  }
  return { n: null, steps, stop };
}

/** Euler's criterion, independently of the Jacobi search: every 2 ≤ a < n is a residue and n is not. */
export function eulerConfirms(q: bigint, n: number): boolean {
  const ctr = newCounter();
  const e = (q - ONE) / TWO;
  if (q < BigInt(NUMBER_EULER_LIMIT)) {
    const qn = Number(q);
    const en = Number(e);
    for (let a = 2; a < n; a++) if (powModNumber(a, en, qn, ctr) !== 1) return false;
    return powModNumber(n, en, qn, ctr) === qn - 1;
  }
  for (let a = 2; a < n; a++) if (powMod(BigInt(a), e, q, ctr) !== ONE) return false;
  return powMod(BigInt(n), e, q, ctr) === q - ONE;
}

/** Seeded Las Vegas control: uniform a in [2, q − 1] until (a/q) = −1. Returns the symbols evaluated. */
export function randomSearchSteps(q: bigint, rng: SplitMix64): number {
  let steps = 0;
  for (;;) {
    steps++;
    const a = rng.range(TWO, q - ONE);
    if (jacobiBig(a, q) === -1) return steps;
    if (steps > 10_000) throw new Error("Las Vegas control did not stop");
  }
}

/** The forced-residue limit F for a band: the largest prime with 8·Π_{3≤p≤F} p ≤ 2^(bits − headroom). */
export function forcedLimit(bits: number): { F: number; M: bigint; primes: number[] } {
  const cap = BigInt(2) ** BigInt(bits - P.forcedModulusHeadroomBits);
  let M = BigInt(8);
  let F = 2;
  const primes: number[] = [];
  for (const p of [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97]) {
    if (M * BigInt(p) > cap) break;
    M *= BigInt(p);
    F = p;
    primes.push(p);
  }
  return { F, M, primes };
}

function modInverse(a: bigint, m: bigint): bigint {
  let [r0, r1] = [((a % m) + m) % m, m];
  let [s0, s1] = [ONE, ZERO];
  while (r1 !== ZERO) {
    const qd = r0 / r1;
    [r0, r1] = [r1, r0 - qd * r1];
    [s0, s1] = [s1, s0 - qd * s1];
  }
  if (r0 !== ONE) throw new Error("not invertible");
  return ((s0 % m) + m) % m;
}

/** A random q ≡ 1 (mod 8), q mod p a nonzero square for every odd prime p ≤ F, with exactly `bits` bits (not yet tested prime). */
export function forcedCandidate(bits: number, rng: SplitMix64): bigint {
  const { M, primes } = forcedLimit(bits);
  let r = ONE;
  let mod = BigInt(8);
  for (const p of primes) {
    const pb = BigInt(p);
    const u = rng.range(ONE, pb - ONE);
    const s = (u * u) % pb;
    // r' ≡ r (mod mod), r' ≡ s (mod p)
    const k = (((s - r) % pb + pb) % pb) * modInverse(mod % pb, pb) % pb;
    r += mod * k;
    mod *= pb;
  }
  const lo = ONE << BigInt(bits - 1);
  const hi = (ONE << BigInt(bits)) - ONE;
  const tLo = (lo - r + M - ONE) / M;
  const tHi = (hi - r) / M;
  return r + M * rng.range(tLo < ZERO ? ZERO : tLo, tHi);
}

export interface NqrExperimentArgs {
  split: ConsequenceSplit;
  scope?: ConsequenceScope;
  /** The run's request seed: drives only the Las Vegas control. */
  seed: string;
  deadlineNs?: bigint | null;
  maxRssBytes?: number | null;
  onTrial?: (trial: ConsequenceTrial) => void;
}

export function runNqrExperiment(args: NqrExperimentArgs): ConsequenceSummary {
  const frozen = frozenScope("H-NQR-1", args.split);
  const scope = args.scope ?? frozen;
  const isFrozen = scope.exhaustiveLimit === frozen.exhaustiveLimit && scope.samplesPerGroup === frozen.samplesPerGroup;
  const control = newControl(args.deadlineNs, args.maxRssBytes);
  const ladder = P.precisionBits;
  const exact = new ExactPrimes(10_000_000);
  const groups = new GroupAccumulator();
  const verdicts = emptyVerdicts();
  let firstFailure: ConsequenceSummary["firstFailure"] = null;
  let trials = 0;
  let instances = 0;
  let totals = { searchNs: 0, boundNs: 0, steps: 0 };
  const emit = (t: ConsequenceTrial) => { trials++; args.onTrial?.(t); };
  const fail = (group: string, at: string, v: InstanceVerdict) => { if (!firstFailure) firstFailure = { group, at, verdict: v }; };

  // ── exhaustive development primes, in log-spaced blocks ───────────────────────────────────────────────────────
  if (args.split === "development" && scope.exhaustiveLimit >= P.qMin && !budgetHit(control)) {
    const edges = logBlockEdges(P.qMin, scope.exhaustiveLimit, P.exhaustiveBlocksPerDecade);
    const blocks = Math.max(1, edges.length - 1);
    for (let b = 0; b < blocks; b++) {
      if (budgetHit(control) || firstFailure) break;
      const from = edges[b];
      const to = edges[Math.min(b + 1, edges.length - 1)];
      const last = b === blocks - 1;
      const v = emptyVerdicts();
      let maxN = 0, maxNAt = 0, maxRatio = -1, maxRatioAt = 0, ratioSum = 0, steps = 0, searchNs = 0, boundNs = 0, primes = 0, bachMax = -1;
      // Monotone pre-check: (log q)² is increasing, so n < ⌊lower((log from)²)⌋ certifies n < (log q)² for every q ≥ from.
      const tb = nowNs();
      const blockFloor = Number(floorOfLower(logSquared(from, ladder[0])));
      boundNs += since(tb);
      for (let q = from; last ? q <= to : q < to; q++) {
        if (q < 5 || exact.table[q] !== 1) continue;
        primes++;
        const r = leastNonResidue(BigInt(q));
        steps += r.steps;
        searchNs += r.searchNs;
        let verdict: InstanceVerdict;
        if (!eulerConfirms(BigInt(q), r.n)) verdict = "method_disagreement";
        else if (r.n < blockFloor) verdict = "within_bound"; // n < ⌊lower((log from)²)⌋ ≤ (log from)² ≤ (log q)²
        else {
          const t1 = nowNs();
          verdict = compareWithBound(r.n, (prec) => logSquared(q, prec), true, ladder).verdict;
          boundNs += since(t1);
        }
        v[verdict]++;
        const ratio = r.n / Math.pow(Math.log(q), 2);
        ratioSum += ratio;
        if (r.n > maxN) { maxN = r.n; maxNAt = q; }
        if (ratio > maxRatio) { maxRatio = ratio; maxRatioAt = q; }
        bachMax = Math.max(bachMax, ratio / 2);
        if (isFailure(verdict)) { fail(`exhaustive ${decadeLabel(from)}`, String(q), verdict); break; }
      }
      if (primes === 0) continue;
      for (const k of Object.keys(v)) verdicts[k] += v[k];
      instances += primes;
      totals = { searchNs: totals.searchNs + searchNs, boundNs: totals.boundNs + boundNs, steps: totals.steps + steps };
      const group = `exhaustive ${decadeLabel(from)}`;
      groups.add(group, { verdicts: v, instances: primes, observed: maxN, observedAt: `q = ${maxNAt}`, ratio: maxRatio, ratioSum, ratioCount: primes, ratioAt: `q = ${maxRatioAt}`, controlRatio: bachMax, steps, searchNs, boundNs });
      emit({
        schema: "riemann-conseq-trial/v1", hypothesisId: "H-NQR-1", protocolId: P.protocolId, split: args.split, unit: "block", group, index: trials,
        input: { qFrom: from, qTo: to, toInclusive: last, primes },
        correctness: { verdicts: v, worst: worstOf(v), detail: { check: "Euler's criterion on every n(q); certified n(q) < (log q)^2" } },
        observed: { maxLeastNonResidue: maxN, atQ: maxNAt, symbolsEvaluated: steps },
        bounds: { blockFloorOfBound: blockFloor, maxRatioApprox: maxRatio, maxRatioAtQ: maxRatioAt, maxBachRestatedRatioApprox: bachMax },
        cost: { searchNs, boundNs },
      });
    }
  }

  // ── sampled primes by band and class ─────────────────────────────────────────────────────────────────────────
  const bands: readonly number[] = args.split === "development" ? P.developmentBands : P.heldOutBands;
  const lvRng = new SplitMix64(`H-NQR-1/las-vegas/${args.seed}`);
  for (const bits of bands) {
    for (const cls of P.classes) {
      const rng = new SplitMix64(`${P.sampleSeed}/${args.split}/${bits}/${cls}`);
      const group = `${bits}-bit ${cls}`;
      const forced = cls === "forced-residue" ? forcedLimit(bits).F : null;
      for (let i = 0; i < scope.samplesPerGroup; i++) {
        if (budgetHit(control) || firstFailure) break;
        let q: bigint;
        let basis: string;
        const tg = nowNs();
        for (;;) {
          const cand = cls === "uniform" ? rng.oddWithBits(bits) : forcedCandidate(bits, rng);
          const pr = sampledPrimality(cand, exact, P.exactPrimalityBelowBits);
          if (pr.prime) { q = cand; basis = pr.basis; break; }
        }
        const genNs = since(tg);
        const r = leastNonResidue(q);
        const bounded = boundedLeastNonResidue(q);
        const tv = nowNs();
        const euler = eulerConfirms(q, r.n);
        const verifyNs = since(tv);
        const tb = nowNs();
        const cmp = compareWithBound(r.n, (prec) => logSquared(q, prec), true, ladder);
        const boundNs = since(tb);
        const bach = compareWithBound(r.n, (prec) => twiceLogSquared(q, prec), true, [64]);
        let verdict: InstanceVerdict = cmp.verdict;
        if (!euler || bounded.n !== r.n || bounded.steps !== r.steps || (forced !== null && r.n <= forced)) verdict = "method_disagreement";
        const lv = randomSearchSteps(q, lvRng);
        verdicts[verdict]++;
        instances++;
        const ratio = r.n / cmp.boundApprox;
        const v = emptyVerdicts();
        v[verdict]++;
        totals = { searchNs: totals.searchNs + r.searchNs, boundNs: totals.boundNs + boundNs, steps: totals.steps + r.steps };
        groups.add(group, { verdicts: v, instances: 1, observed: r.n, observedAt: `q = ${q}`, ratio, ratioSum: ratio, ratioCount: 1, ratioAt: `q = ${q}`, controlRatio: r.n / bach.boundApprox, steps: r.steps, searchNs: r.searchNs, boundNs });
        emit({
          schema: "riemann-conseq-trial/v1", hypothesisId: "H-NQR-1", protocolId: P.protocolId, split: args.split, unit: "instance", group, index: trials,
          input: { q: q.toString(), bits, class: cls, forcedResiduesThrough: forced, primality: basis },
          correctness: {
            verdicts: v, worst: verdict,
            detail: { euler, boundedAgreesWithUnbounded: bounded.n === r.n && bounded.steps === r.steps, boundedStop: bounded.stop.toString(), comparisonPrecisionBits: cmp.prec },
          },
          observed: { leastNonResidue: r.n, symbolsEvaluated: r.steps, lasVegasSymbols: lv },
          bounds: { lls: cmp.bound, ratioApprox: ratio, bachRestated: bach.bound, bachRestatedRatioApprox: r.n / bach.boundApprox },
          cost: { searchNs: r.searchNs, boundNs, verifyNs, generateNs: genNs },
        });
        if (isFailure(verdict)) fail(group, `q = ${q}`, verdict);
      }
    }
  }

  const stoppedBy: ConsequenceSummary["stoppedBy"] = firstFailure ? "first_failure" : control.stoppedBy;
  return {
    protocolId: P.protocolId, hypothesisId: "H-NQR-1", split: args.split, scope,
    observedLabel: "least quadratic non-residue n(q)", boundLabel: "(log q)² (LLS Cor. 1.1, GRH)", controlBoundLabel: "2·(log q)² (Bach, as restated by LLS; provisional)",
    trialsRun: trials, instances, verdicts, firstFailure, stoppedBy,
    hypothesisResult: hypothesisResultOf(args.split, isFrozen, stoppedBy, verdicts),
    groups: groups.groups(),
    cost: {
      searchNs: totals.searchNs, boundNs: totals.boundNs, searchSteps: totals.steps,
      note: "The bounded and unbounded searches evaluate the same symbols (checked per sampled prime): the bound adds its enclosure time and a proof of where the search must stop, never a shorter search.",
    },
    peakRssBytes: control.peakRss,
  };
}
