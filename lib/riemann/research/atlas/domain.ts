/**
 * The atlas's DOMAIN layer: ζ(σ + it) on a rectangular grid of the closed strip σ ∈ [0, 4], |t| ≤ 1000, by the
 * existing Euler–Maclaurin evaluator (zeta/euler-maclaurin.ts) — no new zeta science here, only the grid.
 *
 * Grid: `width` columns in σ and `height` rows in t, endpoints INCLUDED (σ_0 = σ.min, σ_{width−1} = σ.max; the same
 * for t), row-major with row 0 = t.min: cell (row j, column i) is index j·width + i. Each cell carries Re ζ, Im ζ and
 * an error statement err = truncation bound + rounding estimate, exactly as zetaEM reports them (the truncation bound is
 * Edwards' §6.4 remainder form, restated from memory — "unverified citation"; the rounding term is an ESTIMATE, not
 * interval arithmetic). A cell exactly at the pole s = 1 has no value: re, im and err are null there and the layer
 * says which index (`poleIndex`).
 *
 * σ < 0 (the functional equation) is NOT offered: it needs a complex Γ with its own error statement and log-space
 * evaluation of χ(s) (|sin(πs/2)| overflows double precision near |t| ≈ 450); not built.
 */
import { zetaEM } from "../zeta/euler-maclaurin.ts";

export const DOMAIN_LIMITS = {
  sigmaMin: 0,
  sigmaMax: 4,
  tAbsMax: 1000,
  minSide: 16,
  maxSide: 512,
  maxCells: 262144,
} as const;

/** A cell whose err exceeds this absolute bound is counted in `cellsOverErrorThreshold`. Fixed; echoed in the report. */
export const DOMAIN_ERROR_THRESHOLD = 1e-10;

/** The i-th of n equally spaced points from lo to hi, endpoints exact. */
export function gridCoordinate(lo: number, hi: number, n: number, i: number): number {
  if (i <= 0) return lo;
  if (i >= n - 1) return hi;
  return lo + ((hi - lo) * i) / (n - 1);
}

export interface DomainRow {
  row: number;
  t: number;
  re: (number | null)[];
  im: (number | null)[];
  err: (number | null)[];
}

export interface DomainSummary {
  cells: number;
  rowsComputed: number;
  maxError: number;
  cellsOverErrorThreshold: number;
  poleIndex: number | null;
  maxEulerMaclaurinN: number;
  maxCorrectionTerms: number;
}

/** One row of the grid (t fixed). */
export function domainRow(sigma: readonly [number, number], width: number, t: number, row: number): DomainRow & { maxN: number; maxM: number } {
  const re: (number | null)[] = [];
  const im: (number | null)[] = [];
  const err: (number | null)[] = [];
  let maxN = 0;
  let maxM = 0;
  for (let i = 0; i < width; i++) {
    const s = gridCoordinate(sigma[0], sigma[1], width, i);
    if (s === 1 && t === 0) { re.push(null); im.push(null); err.push(null); continue; }
    const v = zetaEM(s, t);
    const e = v.truncationBound + v.roundingEstimate;
    if (!Number.isFinite(v.re) || !Number.isFinite(v.im) || !Number.isFinite(e)) throw new RangeError(`zetaEM gave a non-finite value at σ=${s}, t=${t}`);
    re.push(v.re);
    im.push(v.im);
    err.push(e);
    if (v.N > maxN) maxN = v.N;
    if (v.m > maxM) maxM = v.m;
  }
  return { row, t, re, im, err, maxN, maxM };
}

/** Validate a domain request's numbers; returns the refusal reason or null. */
export function domainRequestProblem(sigma: unknown, t: unknown, width: unknown, height: unknown): string | null {
  const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x)) && (v[0] as number) < (v[1] as number);
  if (!pair(sigma)) return "sigma";
  if (!pair(t)) return "t";
  const [s0, s1] = sigma as number[];
  const [t0, t1] = t as number[];
  if (s0 < DOMAIN_LIMITS.sigmaMin || s1 > DOMAIN_LIMITS.sigmaMax) return "sigma_range";
  if (t0 < -DOMAIN_LIMITS.tAbsMax || t1 > DOMAIN_LIMITS.tAbsMax) return "t_range";
  const side = (v: unknown) => Number.isInteger(v) && (v as number) >= DOMAIN_LIMITS.minSide && (v as number) <= DOMAIN_LIMITS.maxSide;
  if (!side(width)) return "width";
  if (!side(height)) return "height";
  if ((width as number) * (height as number) > DOMAIN_LIMITS.maxCells) return "cells";
  return null;
}
