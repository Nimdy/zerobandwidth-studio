/**
 * Frozen H-PRIM-1 experiment protocol, v1 (2026-12-01). Frozen BEFORE any run; a change is a new version.
 *
 * Bands are exact bit lengths for primes, random odd n and semiprimes. Composite families that exist only at
 * special sizes (base-2 strong pseudoprimes above 24 bits, some Carmichael bands) take members whose bit length
 * lies in (previous band, band]; each trial records its actual bit length. The held-out bands are never used to
 * pick a parameter (there are no tuned parameters: base sets and bounds are fixed by their theorems).
 */

export const PRIMALITY_CLASSES = ["prime", "random-odd", "carmichael", "spsp2", "semiprime"] as const;
export type PrimalityClass = (typeof PRIMALITY_CLASSES)[number];

export const H_PRIM_1_PROTOCOL = {
  protocolId: "h-prim-1-protocol/v1",
  hypothesisId: "H-PRIM-1",
  frozenAt: "2026-12-01",
  developmentBands: [16, 24, 32, 48, 64, 80, 96, 112, 128],
  heldOutBands: [40, 72, 104, 160, 192],
  classes: PRIMALITY_CLASSES,
  /** Probabilistic arm: rounds (error ≤ 4^-rounds per composite). */
  probabilisticRounds: 20,
  /** Exact reference: trial division below 2^44 (above: refused). */
  exactTrialLimitBits: 44,
  /** Below or at this band, Carmichael and base-2 strong pseudoprimes are enumerated exhaustively in the band. */
  enumerateUpToBits: 24,
  /** Truth for a random odd n that no witness disproves and no proof covers is "unknown"; witnesses searched to here. */
  witnessSearchMaxBase: 64,
} as const;

/**
 * The bit-length window (lo, hi] a special-size family member must fall in for band b. Windows are taken over the
 * UNION of development and held-out bands, so the two splits never share a family member.
 */
export function bandWindow(band: number): { loExclusive: number; hi: number } {
  const sorted: number[] = [...H_PRIM_1_PROTOCOL.developmentBands, ...H_PRIM_1_PROTOCOL.heldOutBands].sort((a, b) => a - b);
  const i = sorted.indexOf(band);
  if (i < 0) throw new RangeError("band is not a frozen H-PRIM-1 band");
  return { loExclusive: i === 0 ? 2 : sorted[i - 1], hi: band };
}
