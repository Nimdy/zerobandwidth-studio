/**
 * The finite H-ARITH-1 experiment (P08): for every checkpoint x of a frozen split, CORRECTNESS FIRST (does the
 * certified Schoenfeld interval contain the exact ψ(x) enclosure?), then cost and width against the exact control.
 * Also certifies the theorem's strict inequality on every real-x block of the split's range.
 *
 * Stopping rule (frozen): stop at budget or at the first enclosure failure ("violated").
 */
import { approx, toDecimalBounds, widthDecimal, type Interval } from "./interval.ts";
import { psiAt, sweepPsi } from "./psi.ts";
import { checkBlock, checkEnclosure } from "./schoenfeld.ts";
import { H_ARITH_1_PROTOCOL, developmentGrid, heldOutSample } from "./protocol.ts";

export type ArithSplit = "development" | "held-out";

export interface ArithTrial {
  schema: "riemann-arith-trial/v1";
  hypothesisId: "H-ARITH-1";
  protocolId: string;
  split: ArithSplit;
  x: number;
  correctness: { verdict: string; theoremAtX: string };
  control: { psi: { lo: string; hi: string }; psiWidthUpper: string; primeCount: number; primePowerCount: number };
  candidate: { interval: { lo: string; hi: string } | null; bound: { lo: string; hi: string } | null; widthApprox: number | null };
  /** DISPLAY ONLY: (ψ(x) − x)/B(x) from midpoints. */
  normalizedErrorApprox: number | null;
  cost: { candidateNs: number; controlSweepNs: number };
}

export interface ArithExperimentArgs {
  split: ArithSplit;
  heldOutCount?: number;
  prec?: number;
  segmentSize?: number;
  chunkBits?: number;
  /** Override the frozen checkpoints (tests only; the provider always uses the protocol). */
  pointsOverride?: readonly number[];
  deadlineNs?: bigint | null;
  maxRssBytes?: number | null;
  onTrial?: (trial: ArithTrial) => void;
}

export interface ArithSummary {
  protocolId: string;
  split: ArithSplit;
  limit: number;
  checkpointsPlanned: number;
  checkpointsRun: number;
  verdicts: Record<string, number>;
  theoremAtX: Record<string, number>;
  firstFailure: number | null;
  stoppedBy: "completed" | "first_enclosure_failure" | "wall_budget" | "rss_budget";
  maxAbsNormalizedErrorApprox: { value: number; x: number } | null;
  coverage: {
    range: string;
    blocks: number;
    certified: number;
    indeterminate: number;
    outOfScope: number;
    minUpperMarginApprox: { value: number; atStart: string } | null;
    minLowerMarginApprox: { value: number; atStart: string } | null;
    indeterminateSamples: Array<{ start: string; endExclusive: number; upper: number; lower: number }>;
  };
  timing: {
    sweepNs: number;
    logEvaluations: number;
    candidateNsMedian: number | null;
    candidateNsMax: number | null;
    isolatedControl: Array<{ x: number; ns: number; logEvaluations: number }>;
  };
  widthsAtDecades: Array<{ x: number; candidateWidthApprox: number; controlWidthUpper: string }>;
  peakRssBytes: number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export function runArithExperiment(args: ArithExperimentArgs): ArithSummary {
  const P = H_ARITH_1_PROTOCOL;
  const prec = args.prec ?? 64;
  const points = args.pointsOverride
    ? [...args.pointsOverride]
    : args.split === "development"
      ? developmentGrid()
      : heldOutSample(args.heldOutCount ?? P.heldOutSampleSize);
  const limit = points[points.length - 1];
  const coverageFrom = args.split === "held-out" && !args.pointsOverride ? P.heldOutMinExclusive : 0;
  const deadline = args.deadlineNs ?? null;
  const maxRss = args.maxRssBytes ?? null;
  let peakRss = process.memoryUsage().rss;
  let stoppedBy: ArithSummary["stoppedBy"] = "completed";
  const verdicts: Record<string, number> = {};
  const theorem: Record<string, number> = {};
  const candidateNs: number[] = [];
  let firstFailure: number | null = null;
  let maxNorm: { value: number; x: number } | null = null;
  let run = 0;
  const widths: ArithSummary["widthsAtDecades"] = [];
  const cov = { blocks: 0, certified: 0, indeterminate: 0, outOfScope: 0 };
  let minUpper: { value: number; atStart: string } | null = null;
  let minLower: { value: number; atStart: string } | null = null;
  const indeterminateSamples: ArithSummary["coverage"]["indeterminateSamples"] = [];

  const budgetHit = (): boolean => {
    const rss = process.memoryUsage().rss;
    if (rss > peakRss) peakRss = rss;
    if (maxRss !== null && rss > maxRss) { stoppedBy = "rss_budget"; return true; }
    if (deadline !== null && process.hrtime.bigint() > deadline) { stoppedBy = "wall_budget"; return true; }
    return false;
  };

  const sweep = sweepPsi({
    limit,
    prec,
    segmentSize: args.segmentSize,
    chunkBits: args.chunkBits,
    perEventUpTo: P.perEventUpTo,
    points,
    shouldStop: budgetHit,
    onBlock: (block) => {
      if (block.endExclusive <= coverageFrom + 1) return;
      const r = checkBlock(block, prec);
      cov.blocks++;
      if (r.verdict === "certified") cov.certified++;
      else if (r.verdict === "out_of_scope") { cov.outOfScope++; return; }
      else {
        cov.indeterminate++;
        if (indeterminateSamples.length < 100) indeterminateSamples.push({ start: `${r.startNum}/${r.startDen}`, endExclusive: r.endExclusive, upper: r.upperMarginApprox, lower: r.lowerMarginApprox });
      }
      const start = `${r.startNum}/${r.startDen}`;
      if (!minUpper || r.upperMarginApprox < minUpper.value) minUpper = { value: r.upperMarginApprox, atStart: start };
      if (!minLower || r.lowerMarginApprox < minLower.value) minLower = { value: r.lowerMarginApprox, atStart: start };
    },
    onPoint: (rec) => {
      const t0 = process.hrtime.bigint();
      const c = checkEnclosure(rec.x, { prec, psi: rec.psi });
      const ns = Number(process.hrtime.bigint() - t0);
      run++;
      verdicts[c.verdict] = (verdicts[c.verdict] ?? 0) + 1;
      theorem[c.theoremAtX] = (theorem[c.theoremAtX] ?? 0) + 1;
      let norm: number | null = null;
      let widthApprox: number | null = null;
      if (c.bound && c.candidate) {
        candidateNs.push(ns);
        const B = approx(c.bound);
        norm = (approx(c.psi) - rec.x) / B;
        widthApprox = approx({ lo: c.candidate.hi - c.candidate.lo, hi: c.candidate.hi - c.candidate.lo, prec });
        if (!maxNorm || Math.abs(norm) > Math.abs(maxNorm.value)) maxNorm = { value: norm, x: rec.x };
      }
      const isDecade = Number.isInteger(Math.log10(rec.x)) && Math.pow(10, Math.round(Math.log10(rec.x))) === rec.x;
      if ((isDecade || rec.x === limit) && widthApprox !== null) widths.push({ x: rec.x, candidateWidthApprox: widthApprox, controlWidthUpper: widthDecimal(c.psi, 24) });
      const trial: ArithTrial = {
        schema: "riemann-arith-trial/v1",
        hypothesisId: "H-ARITH-1",
        protocolId: P.protocolId,
        split: args.split,
        x: rec.x,
        correctness: { verdict: c.verdict, theoremAtX: c.theoremAtX },
        control: { psi: toDecimalBounds(c.psi, 12), psiWidthUpper: widthDecimal(c.psi, 24), primeCount: rec.primeCount, primePowerCount: rec.primePowerCount },
        candidate: { interval: c.candidate ? toDecimalBounds(c.candidate, 6) : null, bound: c.bound ? toDecimalBounds(c.bound, 9) : null, widthApprox },
        normalizedErrorApprox: norm,
        cost: { candidateNs: ns, controlSweepNs: Number(rec.sweepNs) },
      };
      if (args.onTrial) args.onTrial(trial);
      if (c.verdict === "violated") { firstFailure = rec.x; stoppedBy = "first_enclosure_failure"; return "stop"; }
      if (budgetHit()) return "stop";
      return undefined;
    },
  });

  const isolated: ArithSummary["timing"]["isolatedControl"] = [];
  if (stoppedBy === "completed" && args.split === "development" && !args.pointsOverride) {
    for (const x of [100_000, 1_000_000, 10_000_000]) {
      if (budgetHit()) break;
      const t0 = process.hrtime.bigint();
      const r = psiAt(x, { prec, segmentSize: args.segmentSize, chunkBits: args.chunkBits });
      isolated.push({ x, ns: Number(process.hrtime.bigint() - t0), logEvaluations: r.logEvaluations });
    }
  }

  return {
    protocolId: P.protocolId,
    split: args.split,
    limit,
    checkpointsPlanned: points.length,
    checkpointsRun: run,
    verdicts,
    theoremAtX: theorem,
    firstFailure,
    stoppedBy,
    maxAbsNormalizedErrorApprox: maxNorm,
    coverage: {
      range: args.split === "held-out" && !args.pointsOverride ? `(${P.heldOutMinExclusive}, ${sweep.reached}]` : `[73.2, ${sweep.reached}]`,
      ...cov,
      minUpperMarginApprox: minUpper,
      minLowerMarginApprox: minLower,
      indeterminateSamples,
    },
    timing: {
      sweepNs: Number(sweep.sweepNs),
      logEvaluations: sweep.logEvaluations,
      candidateNsMedian: median(candidateNs),
      candidateNsMax: candidateNs.length ? Math.max(...candidateNs) : null,
      isolatedControl: isolated,
    },
    widthsAtDecades: widths,
    peakRssBytes: peakRss,
  };
}

export type { Interval };
