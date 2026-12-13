/**
 * Read-only mathematical reference tables for the Riemann Lab atlas. Pure data, browser-safe.
 *
 * These are PUBLISHED reference values with recorded provenance, not local proof evidence, not a complete
 * enumeration and not an experiment result. Each value states how it is checked here:
 *  - prime counts π(10^n) for n ≤ 7 are re-derived by an exact sieve in tests/riemann-provenance.test.mjs;
 *    n = 8 and 9 stay reference-only until a governed CPU run computes them.
 *  - zeta zero ordinates are reference-only; nothing in this repository computes ζ yet.
 * Numeric constants are mathematical facts; the cited pages carry their own terms (OEIS: CC BY-SA 4.0;
 * LMFDB: CC BY-SA 4.0), recorded here as attribution. No page content is reproduced.
 */

export interface ReferenceTable<T> {
  tableId: string;
  title: string;
  provenance: ReadonlyArray<{ label: string; url: string; terms: string }>;
  localCheck: string;
  values: readonly T[];
}

export interface ZetaZeroRow {
  index: number;
  /** Imaginary part t of ρ = 1/2 + it, as a decimal string truncated to 12 places (not rounded by us). */
  ordinate: string;
}

export interface PrimeCountRow {
  exponent: number;
  /** π(10^exponent), exact, as a decimal string. */
  count: string;
  /** "sieve-checked" when a test in this repository re-derives it exactly; otherwise "reference-only". */
  check: "sieve-checked" | "reference-only";
}

export const ZETA_ZERO_ORDINATES: ReferenceTable<ZetaZeroRow> = {
  tableId: "zeta-zero-ordinates-first-10/v1",
  title: "First ten nontrivial zeta zeros (positive imaginary part)",
  provenance: [
    { label: "LMFDB — Zeros of ζ(s)", url: "https://www.lmfdb.org/zeros/zeta/", terms: "CC BY-SA 4.0 (site terms); values restated as facts with attribution" },
    { label: "OEIS A058303 (first zero, decimal expansion)", url: "https://oeis.org/A058303", terms: "CC BY-SA 4.0" },
  ],
  localCheck: "Not computed locally. A displayed ordinate on the critical line is a published reference value, not a check of RH.",
  values: [
    { index: 1, ordinate: "14.134725141734" },
    { index: 2, ordinate: "21.022039638771" },
    { index: 3, ordinate: "25.010857580145" },
    { index: 4, ordinate: "30.424876125859" },
    { index: 5, ordinate: "32.935061587739" },
    { index: 6, ordinate: "37.586178158825" },
    { index: 7, ordinate: "40.918719012147" },
    { index: 8, ordinate: "43.327073280914" },
    { index: 9, ordinate: "48.005150881167" },
    { index: 10, ordinate: "49.773832477672" },
  ],
};

export const PRIME_COUNTS: ReferenceTable<PrimeCountRow> = {
  tableId: "prime-counts-powers-of-ten/v1",
  title: "π(10ⁿ), n = 1–9",
  provenance: [
    { label: "OEIS A006880 — number of primes < 10^n", url: "https://oeis.org/A006880", terms: "CC BY-SA 4.0" },
  ],
  localCheck: "n ≤ 7 re-derived exactly by a sieve in the test suite; n = 8, 9 reference-only.",
  values: [
    { exponent: 1, count: "4", check: "sieve-checked" },
    { exponent: 2, count: "25", check: "sieve-checked" },
    { exponent: 3, count: "168", check: "sieve-checked" },
    { exponent: 4, count: "1229", check: "sieve-checked" },
    { exponent: 5, count: "9592", check: "sieve-checked" },
    { exponent: 6, count: "78498", check: "sieve-checked" },
    { exponent: 7, count: "664579", check: "sieve-checked" },
    { exponent: 8, count: "5761455", check: "reference-only" },
    { exponent: 9, count: "50847534", check: "reference-only" },
  ],
};
