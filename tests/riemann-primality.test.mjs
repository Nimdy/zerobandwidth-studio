// P08 primality (H-PRIM-1): the four methods against an exhaustive sieve, adversarial composites, the range-proven
// refusal, the certified Miller–Bach base count, Pocklington certificates, and a deliberate-mutation proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { simpleSieve } from "../lib/riemann/research/arith/psi.ts";
import * as I from "../lib/riemann/research/arith/interval.ts";
import { FIRST_PRIMES, SplitMix64, decompose, newCounter, strongProbablePrime } from "../lib/riemann/research/primality/modular.ts";
import {
  RANGE_PROVEN_LIMIT,
  RANGE_PROVEN_TIERS,
  exactReference,
  millerBach,
  millerBachBaseBound,
  probabilistic,
  rangeProven,
} from "../lib/riemann/research/primality/methods.ts";
import {
  certifiedPrime,
  chernickCarmichael,
  findStrongWitness,
  isStrongPseudoprimeBase,
  korselt,
  specialStrongPseudoprimes,
  verifyPocklington,
} from "../lib/riemann/research/primality/certificates.ts";
import { runPrimalityExperiment } from "../lib/riemann/research/primality/experiment.ts";
import { bandWindow } from "../lib/riemann/research/primality/protocol.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const LIMIT = 1_000_000;
const SIEVE = simpleSieve(LIMIT);

test("all four methods agree with the sieve for every 2 ≤ n < 10^6", () => {
  const disagreements = [];
  for (let n = 2; n < LIMIT; n++) {
    const truth = SIEVE[n] === 1 ? "prime" : "composite";
    const results = [
      exactReference(n, { table: SIEVE }),
      rangeProven(n),
      probabilistic(n, 25, "riemann-primality-test"),
      millerBach(n),
    ];
    for (const r of results) if (r.verdict !== truth) disagreements.push([n, r.method, r.verdict]);
    if (disagreements.length > 10) break;
  }
  assert.deepEqual(disagreements, []);
});

test("the trial-division route of the exact reference agrees with the sieve and refuses above its limit", () => {
  for (let n = 2; n < 200_000; n += 1) {
    const r = exactReference(n);
    assert.equal(r.verdict, SIEVE[n] ? "prime" : "composite", `n=${n}`);
  }
  assert.equal(exactReference(2n ** 44n + 7n).verdict, "refused");
  assert.equal(exactReference(2n ** 44n + 7n).refusalReason, "above_exact_limit");
});

test("base-2 strong pseudoprimes: the first five (OEIS A001262) fool base 2 alone but no deterministic set", () => {
  const found = [];
  for (let n = 9; n < 10_000 && found.length < 5; n += 2) {
    if (!SIEVE[n] && isStrongPseudoprimeBase(BigInt(n), 2)) found.push(n);
  }
  assert.deepEqual(found, [2047, 3277, 4033, 4681, 8321]);
  for (const n of found) {
    assert.equal(rangeProven(n).verdict, "composite");
    assert.equal(millerBach(n).verdict, "composite");
    assert.equal(probabilistic(n, 25, "s").verdict, "composite");
    assert.ok(millerBach(n).basesTried >= 2, "base 2 alone does not expose it");
  }
});

test("Carmichael numbers (Korselt on exact factorizations) are all called composite", () => {
  const spf = (n) => { for (let p = 2; p * p <= n; p++) if (n % p === 0) return p; return n; };
  const carmichael = [];
  for (let n = 3; n < 100_000; n += 2) {
    if (SIEVE[n]) continue;
    const fs = [];
    let m = n;
    while (m > 1) { const p = spf(m); fs.push(BigInt(p)); m /= p; }
    if (fs.length >= 3 && korselt(BigInt(n), fs)) carmichael.push(n);
  }
  // OEIS A002997 below 10^5
  assert.deepEqual(carmichael, [561, 1105, 1729, 2465, 2821, 6601, 8911, 10585, 15841, 29341, 41041, 46657, 52633, 62745, 63973, 75361]);
  for (const n of carmichael) {
    for (const r of [rangeProven(n), millerBach(n), probabilistic(n, 25, "c")]) assert.equal(r.verdict, "composite", `${r.method} on ${n}`);
  }
  const rng = new SplitMix64("chernick-test");
  for (const bits of [32, 64, 96]) {
    const c = chernickCarmichael(bits, rng);
    assert.ok(c, `no Chernick Carmichael at ${bits} bits`);
    assert.equal(c.n.toString(2).length, bits);
    assert.ok(korselt(c.n, c.factors));
    assert.equal(millerBach(c.n).verdict, "composite");
  }
});

test("range-proven tiers: transcribed ψ_k values are composite, pass their own base set, and the set refuses at ψ_13", () => {
  for (const t of RANGE_PROVEN_TIERS) {
    const n = BigInt(t.psi);
    assert.notEqual(findStrongWitness(n, 400), null, `ψ_${t.k} must be composite`);
    for (const p of FIRST_PRIMES.slice(0, t.k)) assert.ok(isStrongPseudoprimeBase(n, p), `ψ_${t.k} must pass base ${p}`);
    const next = RANGE_PROVEN_TIERS.find((u) => u.k === t.k + 1);
    if (next && BigInt(next.psi) > n) assert.ok(!isStrongPseudoprimeBase(n, FIRST_PRIMES[t.k]), `ψ_${t.k} must fail base ${FIRST_PRIMES[t.k]}`);
    // Every ψ_k below the last is answered correctly (composite) by the NEXT tier's set.
    if (n < RANGE_PROVEN_LIMIT) assert.equal(rangeProven(n).verdict, "composite");
  }
  assert.equal(rangeProven(RANGE_PROVEN_LIMIT).verdict, "refused");
  assert.equal(rangeProven(RANGE_PROVEN_LIMIT).refusalReason, "outside_proven_range");
  assert.equal(rangeProven(RANGE_PROVEN_LIMIT + 2n).verdict, "refused");
  const big = certifiedPrime(100, new SplitMix64("rp-refusal")).p;
  assert.equal(rangeProven(big).verdict, "refused");
  // n < 2^64 is answered with at most the first 12 prime bases
  const r64 = rangeProven(2n ** 64n - 59n); // the largest prime below 2^64
  assert.equal(r64.verdict, "prime");
  assert.ok(r64.detail.k <= 12);
});

test("ψ_1 = 2047 re-derived exhaustively: no odd composite below it passes base 2", () => {
  for (let n = 9; n < 2047; n += 2) if (!SIEVE[n]) assert.ok(!isStrongPseudoprimeBase(BigInt(n), 2), `${n}`);
});

test("ψ_2 = 1373653 re-derived exhaustively: no odd composite below it passes bases 2 and 3", () => {
  const big = simpleSieve(1_373_653);
  const ctr = newCounter();
  for (let n = 9; n < 1_373_653; n += 2) {
    if (big[n]) continue;
    const d = decompose(BigInt(n));
    if (strongProbablePrime(d, 2n, ctr) && strongProbablePrime(d, 3n, ctr)) assert.fail(`${n} passes bases 2 and 3`);
  }
  assert.ok(isStrongPseudoprimeBase(1373653n, 2) && isStrongPseudoprimeBase(1373653n, 3));
});

test("Miller–Bach base count equals ⌊2·ln²n⌋ from a certified enclosure, including near-integer cases", () => {
  for (const n of [5, 7, 101, 7919, 1_000_003, 2147483647]) {
    const { bound } = millerBachBaseBound(n);
    const f = 2 * Math.log(n) ** 2;
    if (Math.abs(f - Math.round(f)) > 1e-6) assert.equal(bound, Math.floor(f));
    const r = millerBach(n);
    assert.equal(r.verdict, "prime");
    assert.equal(r.basesTried, Math.min(bound, n - 1) - 1, `bases 2..min(⌊2ln²n⌋, n−1) for n=${n}`);
  }
  // The n < 10^6 whose 2·ln²n lies closest to an integer: the certified floor must match a 512-bit enclosure.
  let best = { n: 0, dist: 1 };
  for (let n = 3; n < LIMIT; n += 2) {
    const f = 2 * Math.log(n) ** 2;
    const d = Math.abs(f - Math.round(f));
    if (d < best.dist) best = { n, dist: d };
  }
  const v = I.mulInt(I.square(I.lnRational(best.n, 1, 512)), 2);
  assert.equal(I.floorShift(v.lo, 512), I.floorShift(v.hi, 512), "512 bits must resolve it");
  assert.equal(BigInt(millerBachBaseBound(best.n).bound), I.floorShift(v.lo, 512), `n=${best.n} (distance ${best.dist})`);
  // 128-bit numbers use ~0.96·b² bases
  const p128 = certifiedPrime(128, new SplitMix64("mb128")).p;
  const b128 = millerBachBaseBound(p128).bound;
  assert.ok(b128 > 15_000 && b128 < 15_800);
});

test("probabilistic Miller–Rabin states its bound and is reproducible per seed", () => {
  const a = probabilistic(1_000_003, 12, "seed-a");
  assert.equal(a.verdict, "prime");
  assert.equal(a.detail.errorBound, "4^-12");
  assert.equal(a.assurance, "probabilistic");
  // ψ_4 = 3215031751 passes bases 2, 3, 5, 7; random bases expose it, identically for the same seed.
  const r1 = probabilistic(3215031751, 7, "x");
  const r2 = probabilistic(3215031751, 7, "x");
  assert.equal(r1.verdict, "composite");
  assert.deepEqual([r1.witness, r1.basesTried, r1.modmulCount], [r2.witness, r2.basesTried, r2.modmulCount]);
});

test("Pocklington certificates verify for constructed primes and reject tampering", () => {
  const rng = new SplitMix64("pocklington-test");
  for (const bits of [40, 64, 128, 256]) {
    const { p, certificate } = certifiedPrime(bits, rng);
    assert.equal(p.toString(2).length, bits);
    assert.ok(verifyPocklington(certificate), `${bits}-bit certificate`);
    if (bits <= 64) assert.equal(millerBach(p).verdict, "prime");
    assert.equal(probabilistic(p, 10, "pk").verdict, "prime");
    // tampering: wrong n, wrong q, wrong a
    assert.ok(!verifyPocklington({ ...certificate, n: (p + 2n).toString() }));
    assert.ok(!verifyPocklington({ ...certificate, q: "3" }));
    assert.ok(!verifyPocklington({ ...certificate, a: "1" }));
  }
  // A composite cannot be certified even with a large factor of n−1 supplied.
  const q = certifiedPrime(40, rng).p;
  const composite = 2n * 3n * q + 1n;
  if (findStrongWitness(composite, 50) !== null) assert.ok(!verifyPocklington({ n: composite.toString(), q: q.toString(), a: "2", qCertificate: "trial-division" }));
});

test("special base-2 strong pseudoprimes are composite and pass base 2; windows partition the frozen bands", () => {
  const sp = specialStrongPseudoprimes(128);
  assert.ok(sp.some((s) => s.label === "M11") && sp.some((s) => s.label === "F5"));
  assert.ok(!sp.some((s) => ["M13", "M17", "M19", "M31", "M61", "M89", "M107", "M127"].includes(s.label)), "Mersenne primes are excluded by the witness search");
  for (const s of sp) {
    assert.ok(isStrongPseudoprimeBase(s.n, 2));
    assert.notEqual(findStrongWitness(s.n, 64), null);
  }
  assert.deepEqual(bandWindow(48), { loExclusive: 40, hi: 48 });
  assert.deepEqual(bandWindow(40), { loExclusive: 32, hi: 40 });
});

test("a small primality experiment passes with correctness recorded before cost", () => {
  const trials = [];
  const s = runPrimalityExperiment({ split: "development", bands: [16, 32, 64], perClassPerBand: 2, seed: "unit", onTrial: (t) => trials.push(t) });
  assert.equal(s.stoppedBy, "completed");
  assert.equal(s.failures, 0);
  assert.ok(trials.length >= 25);
  for (const t of trials) {
    assert.notEqual(t.correctness.outcome, "fail");
    const keys = Object.keys(t);
    assert.ok(keys.indexOf("correctness") < keys.indexOf("methods"));
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Deliberate mutation: drop Miller–Bach's bases above 2 and show a pseudoprime slips through.
// ---------------------------------------------------------------------------------------------------------------

test("MUTATION: Miller–Bach with only base 2 calls 2047 prime, and the sieve comparison catches it", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-prim-mutant-"));
  try {
    mkdirSync(path.join(dir, "arith"));
    mkdirSync(path.join(dir, "primality"));
    writeFileSync(path.join(dir, "arith", "interval.ts"), readFileSync(path.join(ROOT, "lib/riemann/research/arith/interval.ts")));
    writeFileSync(path.join(dir, "primality", "modular.ts"), readFileSync(path.join(ROOT, "lib/riemann/research/primality/modular.ts")));
    const src = readFileSync(path.join(ROOT, "lib/riemann/research/primality/methods.ts"), "utf8");
    const target = "const lastBase = Math.min(bound, nMinus1);";
    assert.ok(src.includes(target), "mutation target missing");
    writeFileSync(path.join(dir, "primality", "methods.ts"), src.replace(target, "const lastBase = Math.min(2, nMinus1);"));
    const mutant = await import(pathToFileURL(path.join(dir, "primality", "methods.ts")).href);
    const slipped = [];
    for (let n = 3; n < 20_000; n += 2) {
      if (mutant.millerBach(n).verdict === "prime" && !SIEVE[n]) slipped.push(n);
    }
    assert.ok(slipped.includes(2047), `expected 2047 to slip through the mutant, got ${slipped.slice(0, 5)}`);
    assert.equal(millerBach(2047).verdict, "composite", "the real implementation is not fooled");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
