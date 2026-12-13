/**
 * Frozen protocols of the P08 follow-on experiments H-NQR-1, H-GAP-1 and H-APR-1, v1 (2026-12-01). Frozen BEFORE any
 * run. A change to any range, sample size, seed, class or precision ladder is a new protocol version; these records
 * are never edited in place.
 *
 * The bounds each protocol tests were read verbatim from the arXiv versions recorded here (cards CARD-LLS-NQR,
 * CARD-CMS-GAP, CARD-LLS-AP in ../cards.ts). "log" is the natural logarithm throughout.
 *
 * The request seed of a run never reaches a frozen sample: every sample below is drawn from the protocol's own seed.
 * The request seed drives only H-NQR-1's randomised Las Vegas control.
 */
import { SplitMix64 } from "../primality/modular.ts";

export const CONSEQUENCE_HYPOTHESES = ["H-NQR-1", "H-GAP-1", "H-APR-1"] as const;
export type ConsequenceHypothesisId = (typeof CONSEQUENCE_HYPOTHESES)[number];

/** Outward-rounded comparisons start at the first precision and climb the ladder only when undecided. */
const PRECISION_LADDER = [64, 256, 1024] as const;

export const H_NQR_1_PROTOCOL = {
  protocolId: "h-nqr-1-protocol/v1",
  hypothesisId: "H-NQR-1",
  frozenAt: "2026-12-01",
  bound: "n(q) < (log q)^2 for prime q ≥ 5 (Lamzouri–Li–Soundararajan, Corollary 1.1, arXiv:1309.3595v3; assumes GRH)",
  qMin: 5,
  /** Development, exhaustive: every prime 5 ≤ q ≤ this. */
  developmentExhaustiveMax: 10_000_000,
  /** Exhaustive primes are reported in log-spaced blocks (one trial record per block). */
  exhaustiveBlocksPerDecade: 20,
  developmentBands: [32, 40],
  heldOutBands: [48, 56, 64],
  classes: ["uniform", "forced-residue"],
  samplesPerClassPerBand: 256,
  /**
   * forced-residue class: q ≡ 1 (mod 8) and q mod p a nonzero square for every odd prime p ≤ F, so by quadratic
   * reciprocity every prime ≤ F is a residue and n(q) > F. F is the largest prime with 8·Π_{3≤p≤F} p ≤ 2^(bits − 8).
   */
  forcedModulusHeadroomBits: 8,
  sampleSeed: "H-NQR-1/v1/samples/2026-12-01",
  precisionBits: PRECISION_LADDER,
  /** Primality of sampled q: exact trial division below 2^44; above, the range-proven strong-base sets of H-PRIM-1. */
  exactPrimalityBelowBits: 44,
} as const;

export const H_GAP_1_PROTOCOL = {
  protocolId: "h-gap-1-protocol/v1",
  hypothesisId: "H-GAP-1",
  frozenAt: "2026-12-01",
  window: "a prime in [x, x + (22/25)·√x·log x] for real x ≥ 4 (Carneiro–Milinovich–Soundararajan, Theorem 5, arXiv:1708.04122v2; assumes RH)",
  derivedWindow: "a prime in (x, x + h] whenever h ≥ B(x) + B(x+h) + log(x+h)·N(x,h), x ≥ 73.2 (derived here from schoenfeld_strict_bound; card CARD-CMS-GAP)",
  windowNumerator: 22,
  windowDenominator: 25,
  xMin: 4,
  /** Integers at or above this are ≥ 73.2, where the Schoenfeld-derived window is defined. */
  derivedFrom: 74,
  /** Development coverage: every real x in [4, developmentCoverageMax] through every consecutive prime pair. */
  developmentCoverageMax: 100_000_000,
  coverageBlocksPerDecade: 20,
  /** Development checkpoints: every integer 4..denseTo, then this many log-spaced points per decade to the max. */
  denseTo: 1_000,
  checkpointsPerDecade: 60,
  heldOutMinExclusive: 100_000_000,
  heldOutMax: 100_000_000_000_000,
  heldOutSampleSize: 256,
  heldOutSeed: "H-GAP-1/v1/held-out/2026-12-01",
  /** Held-out coverage: every real x in (from, from + length]. */
  heldOutCoverageFrom: 1_000_000_000_000,
  heldOutCoverageLength: 100_000_000,
  heldOutCoverageBlocks: 100,
  precisionBits: PRECISION_LADDER,
} as const;

export const H_APR_1_PROTOCOL = {
  protocolId: "h-apr-1-protocol/v1",
  hypothesisId: "H-APR-1",
  frozenAt: "2026-12-01",
  bound: "P(a, q) ≤ (φ(q)·log q)^2 for q > 3, gcd(a, q) = 1 (Lamzouri–Li–Soundararajan, Corollary 1.2, arXiv:1309.3595v3; assumes GRH)",
  qMinExclusive: 3,
  /** Development: every modulus 4..developmentMaxModulus, every reduced residue. */
  developmentMaxModulus: 1_000,
  heldOutMinExclusive: 1_000,
  heldOutMax: 1_000_000,
  heldOutModuli: 64,
  /** All reduced residues when φ(q) ≤ this; otherwise this many distinct residues drawn from the seed. */
  residuesPerHeldOutModulus: 2_048,
  heldOutSeed: "H-APR-1/v1/held-out/2026-12-01",
  precisionBits: PRECISION_LADDER,
} as const;

export type ConsequenceProtocol = typeof H_NQR_1_PROTOCOL | typeof H_GAP_1_PROTOCOL | typeof H_APR_1_PROTOCOL;

export function consequenceProtocol(id: string): ConsequenceProtocol | null {
  if (id === "H-NQR-1") return H_NQR_1_PROTOCOL;
  if (id === "H-GAP-1") return H_GAP_1_PROTOCOL;
  if (id === "H-APR-1") return H_APR_1_PROTOCOL;
  return null;
}

export function isConsequenceHypothesis(id: string): id is ConsequenceHypothesisId {
  return (CONSEQUENCE_HYPOTHESES as readonly string[]).includes(id);
}

/**
 * The two knobs a TEST budget may narrow (never a route field): the top of the exhaustive part and the number of
 * sampled items per group. The frozen run uses `frozenScope`.
 */
export interface ConsequenceScope {
  /** H-NQR-1: top of the exhaustive prime range (development); H-GAP-1: top of development coverage, or the held-out
   *  coverage length; H-APR-1: largest development modulus. */
  exhaustiveLimit: number;
  /** H-NQR-1: samples per band and class; H-GAP-1: development checkpoints kept (a prefix) or held-out sample size;
   *  H-APR-1: held-out moduli (a prefix of the frozen sample; unused in development). */
  samplesPerGroup: number;
}

export function frozenScope(id: ConsequenceHypothesisId, split: "development" | "held-out"): ConsequenceScope {
  if (id === "H-NQR-1") {
    return { exhaustiveLimit: split === "development" ? H_NQR_1_PROTOCOL.developmentExhaustiveMax : 0, samplesPerGroup: H_NQR_1_PROTOCOL.samplesPerClassPerBand };
  }
  if (id === "H-GAP-1") {
    return split === "development"
      ? { exhaustiveLimit: H_GAP_1_PROTOCOL.developmentCoverageMax, samplesPerGroup: gapDevelopmentCheckpoints().length }
      : { exhaustiveLimit: H_GAP_1_PROTOCOL.heldOutCoverageLength, samplesPerGroup: H_GAP_1_PROTOCOL.heldOutSampleSize };
  }
  return { exhaustiveLimit: split === "development" ? H_APR_1_PROTOCOL.developmentMaxModulus : 0, samplesPerGroup: split === "development" ? 0 : H_APR_1_PROTOCOL.heldOutModuli };
}

/** Is `scope` a narrowing of the frozen scope (every knob ≤ its frozen value, exhaustive tops ≥ their minimum)? */
export function scopeWithinFrozen(id: ConsequenceHypothesisId, split: "development" | "held-out", scope: ConsequenceScope): boolean {
  const frozen = frozenScope(id, split);
  const okInt = (v: number, lo: number, hi: number) => Number.isSafeInteger(v) && v >= lo && v <= hi;
  const minExhaustive = frozen.exhaustiveLimit === 0 ? 0 : id === "H-APR-1" ? 4 : id === "H-NQR-1" ? 5 : id === "H-GAP-1" && split === "development" ? 5 : 1;
  return okInt(scope.exhaustiveLimit, minExhaustive, frozen.exhaustiveLimit) && okInt(scope.samplesPerGroup, 0, frozen.samplesPerGroup);
}

// ---------------------------------------------------------------------------------------------------------------
// Frozen samples and grids (pure functions of the protocol records)

/** H-GAP-1 development checkpoints, ascending, unique. */
export function gapDevelopmentCheckpoints(): number[] {
  const P = H_GAP_1_PROTOCOL;
  const set = new Set<number>();
  for (let x = P.xMin; x <= P.denseTo; x++) set.add(x);
  for (let lo = P.denseTo; lo < P.developmentCoverageMax; lo *= 10) {
    for (let i = 0; i <= P.checkpointsPerDecade; i++) {
      const x = Math.round(lo * Math.pow(10, i / P.checkpointsPerDecade));
      if (x <= P.developmentCoverageMax) set.add(x);
    }
  }
  set.add(P.developmentCoverageMax);
  return [...set].sort((a, b) => a - b);
}

/** H-GAP-1 held-out checkpoints: the first `count` log-uniform draws in (10^8, 10^14] from the frozen seed, plus 10^14. */
export function gapHeldOutSample(count: number = H_GAP_1_PROTOCOL.heldOutSampleSize): number[] {
  const P = H_GAP_1_PROTOCOL;
  if (!Number.isInteger(count) || count < 0 || count > P.heldOutSampleSize) throw new RangeError("held-out count out of range");
  const rng = new SplitMix64(P.heldOutSeed);
  const lo = Math.log(P.heldOutMinExclusive);
  const hi = Math.log(P.heldOutMax);
  const set = new Set<number>();
  for (let i = 0; i < count; i++) {
    const x = Math.round(Math.exp(lo + (hi - lo) * rng.unit()));
    set.add(Math.min(P.heldOutMax, Math.max(P.heldOutMinExclusive + 1, x)));
  }
  set.add(P.heldOutMax);
  return [...set].sort((a, b) => a - b);
}

/** H-APR-1 held-out moduli: the first `count` log-uniform draws in (10^3, 10^6] from the frozen seed, ascending, unique. */
export function aprHeldOutModuli(count: number = H_APR_1_PROTOCOL.heldOutModuli): number[] {
  const P = H_APR_1_PROTOCOL;
  if (!Number.isInteger(count) || count < 0 || count > P.heldOutModuli) throw new RangeError("held-out count out of range");
  const rng = new SplitMix64(P.heldOutSeed);
  const lo = Math.log(P.heldOutMinExclusive);
  const hi = Math.log(P.heldOutMax);
  const set = new Set<number>();
  for (let i = 0; i < count; i++) {
    const q = Math.round(Math.exp(lo + (hi - lo) * rng.unit()));
    set.add(Math.min(P.heldOutMax, Math.max(P.heldOutMinExclusive + 1, q)));
  }
  return [...set].sort((a, b) => a - b);
}

/** Log-spaced block edges over [from, to] (both inclusive ends), `perDecade` per decade, ascending, unique integers. */
export function logBlockEdges(from: number, to: number, perDecade: number): number[] {
  const edges = new Set<number>([from]);
  const lf = Math.log10(from);
  const lt = Math.log10(to);
  const steps = Math.max(1, Math.ceil((lt - lf) * perDecade));
  for (let i = 1; i < steps; i++) edges.add(Math.round(Math.pow(10, lf + ((lt - lf) * i) / steps)));
  edges.add(to);
  return [...edges].filter((e) => e >= from && e <= to).sort((a, b) => a - b);
}
