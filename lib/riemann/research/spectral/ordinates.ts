/**
 * The finite basis data for the zeta predictor (P09-T02): the first k zeta ordinates γ_1..γ_k, COMPUTED locally by
 * lib/riemann/research/zeta (Euler–Maclaurin regime, t < 200), checked against the published first ten, then turned
 * into the decoder's actual finite representation — k unsigned 32-bit half-sample angle steps that travel IN the
 * stream (tables section). A decoder never recomputes an ordinate or a frequency.
 *
 * Frequency map (frozen in protocol.ts):  ω_j = f · π·k/B · γ_j/γ_k,  h_j = round(ω_j · 2^30 / π)
 * so the largest zeta frequency equals f·π·k/B (the DCT's top frequency is π(k−1)/B, Fourier's ≈ π·k/B).
 * The random control draws u_j ∈ (0, 1] from a seeded generator and uses h_j = round(u_j · f·k·2^30/B), sorted.
 */
import { createHash } from "node:crypto";

import { SeededRng } from "../../datasets/prng.ts";
import { ZETA_ZERO_ORDINATES } from "../../sources/reference-data.ts";
import { findZeros } from "../zeta/zeros.ts";

export interface OrdinateTable {
  ordinates: number[];
  /** Half-widths of the computed separating intervals. */
  uncertainties: number[];
  /** Fifteen-significant-digit decimal strings, the recorded identity of the table. */
  decimals: string[];
  sha256: string;
  referenceCheck: { compared: number; agree: number; maxAbsDiffFromTruncation: number };
  countCheck: { T: number; formulaN: number; found: number }[];
}

let cache: OrdinateTable | null = null;

export function zetaOrdinates(count = 32): OrdinateTable {
  if (cache && cache.ordinates.length >= count) return cache;
  if (!Number.isInteger(count) || count < 1 || count > 64) throw new RangeError("ordinate count 1..64");
  const res = findZeros({ t0: 10, t1: 200, maxZeros: count, checkEvery: count, independentCheck: false });
  if (res.zeros.length < count) throw new Error(`only ${res.zeros.length} zeta zeros found below t = 200`);
  if (res.mismatches.length) throw new Error("zeta zero count mismatch while building the basis table; refusing to build it");
  if (res.zeros.some((z) => !z.separated)) throw new Error("an ordinate was not separated; refusing to build the basis table");
  const ordinates = res.zeros.slice(0, count).map((z) => z.t);
  const uncertainties = res.zeros.slice(0, count).map((z) => z.uncertainty);
  let agree = 0;
  let maxAbs = 0;
  for (const row of ZETA_ZERO_ORDINATES.values) {
    const i = row.index - 1;
    if (i >= ordinates.length) continue;
    const ref = Number(row.ordinate);
    const lo = ordinates[i] - uncertainties[i];
    const hi = ordinates[i] + uncertainties[i];
    // the reference is a 12-decimal TRUNCATION: the true value lies in [ref, ref + 1e-12)
    if (hi >= ref - 1e-15 && lo < ref + 1e-12 + 1e-15) agree++;
    maxAbs = Math.max(maxAbs, Math.abs(ordinates[i] - (ref + 0.5e-12)));
  }
  const compared = Math.min(ZETA_ZERO_ORDINATES.values.length, ordinates.length);
  if (agree !== compared) throw new Error("computed ordinates disagree with the published reference; refusing to build the basis table");
  const decimals = ordinates.map((t) => t.toPrecision(15));
  cache = {
    ordinates,
    uncertainties,
    decimals,
    sha256: createHash("sha256").update(decimals.join("\n")).digest("hex"),
    referenceCheck: { compared, agree, maxAbsDiffFromTruncation: maxAbs },
    countCheck: res.checks.map((c) => ({ T: c.T, formulaN: c.formula.N, found: c.found })),
  };
  return cache;
}

const TWO30 = 1073741824;

export function zetaSteps(k: number, blockSize: number, scale: number, ordinates: readonly number[]): number[] {
  if (ordinates.length < k) throw new RangeError("not enough ordinates for k");
  const gk = ordinates[k - 1];
  return ordinates.slice(0, k).map((g) => Math.round((scale * k * (g / gk) * TWO30) / blockSize));
}

export function randomSteps(k: number, blockSize: number, scale: number, domain: string): number[] {
  const rng = new SeededRng(domain, `${k}/${blockSize}/${scale}`);
  const out: number[] = [];
  for (let j = 0; j < k; j++) out.push(Math.round((((rng.nextU32() + 1) / 4294967296) * scale * k * TWO30) / blockSize));
  return out.sort((a, b) => a - b);
}

/** DCT half-steps for the same (k, B), for comparison only (the DCT basis derives them; nothing is stored). */
export function dctSteps(k: number, blockSize: number): number[] {
  const out: number[] = [];
  for (let j = 0; j < k; j++) out.push((j * TWO30) / blockSize);
  return out;
}
