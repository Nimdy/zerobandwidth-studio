/**
 * Frozen H-ARITH-1 experiment protocol, v1 (2026-12-01). Frozen BEFORE any run. A change to any grid, seed or split
 * is a new protocol version; this record is never edited in place.
 *
 * Splits follow the hypothesis' holdout policy: development x ≤ 10^7; held-out sample in (10^7, 10^9].
 */
import { SplitMix64 } from "../primality/modular.ts";

export const H_ARITH_1_PROTOCOL = {
  protocolId: "h-arith-1-protocol/v1",
  hypothesisId: "H-ARITH-1",
  frozenAt: "2026-12-01",
  developmentMax: 10_000_000,
  heldOutMinExclusive: 10_000_000,
  heldOutMax: 1_000_000_000,
  /** Dense development checkpoints: every integer in [denseFrom, denseTo]. */
  denseFrom: 74,
  denseTo: 10_000,
  /** Out-of-scope probes below 73.2 (must report out_of_scope, never a verdict). */
  outOfScopeProbes: [2, 10, 50, 73],
  /** Log-spaced development checkpoints per decade above denseTo. */
  pointsPerDecade: 300,
  /** Held-out sample: this many log-uniform points from the frozen seed, plus 10^9 itself. */
  heldOutSampleSize: 64,
  heldOutSeed: "H-ARITH-1/v1/held-out/2026-12-01",
  /** Real-x block coverage of [73.2, max]: every prime power is its own block below this x. */
  perEventUpTo: 100_000,
} as const;

/** Development checkpoints, ascending, unique. */
export function developmentGrid(): number[] {
  const P = H_ARITH_1_PROTOCOL;
  const set = new Set<number>(P.outOfScopeProbes);
  for (let x = P.denseFrom; x <= P.denseTo; x++) set.add(x);
  for (let lo = P.denseTo; lo < P.developmentMax; lo *= 10) {
    for (let i = 0; i <= P.pointsPerDecade; i++) {
      const x = Math.round(lo * Math.pow(10, i / P.pointsPerDecade));
      if (x <= P.developmentMax) set.add(x);
    }
  }
  set.add(P.developmentMax);
  return [...set].sort((a, b) => a - b);
}

/**
 * Held-out sample, ascending: `count` (≤ heldOutSampleSize) points drawn log-uniformly in (10^7, 10^9] from the
 * frozen seed — always the first `count` draws, so a smaller budget runs a prefix of the same sample — plus 10^9.
 */
export function heldOutSample(count: number = H_ARITH_1_PROTOCOL.heldOutSampleSize): number[] {
  const P = H_ARITH_1_PROTOCOL;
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
