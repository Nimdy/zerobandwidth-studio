// P08 follow-on experiments (H-NQR-1, H-GAP-1, H-APR-1): the certified bound comparisons, the exact searches against
// brute force, the window derived from the strict Schoenfeld bound, the frozen protocols, and deliberate mutations
// proving the correctness checks reach the bugs they claim to catch. Development ranges only: no test reads a
// held-out point, prime or modulus.
import { test } from "node:test";
import assert from "node:assert/strict";

import { approx, lnRational, square } from "../lib/riemann/research/arith/interval.ts";
import { schoenfeldBound } from "../lib/riemann/research/arith/schoenfeld.ts";
import { SplitMix64 } from "../lib/riemann/research/primality/modular.ts";
import {
  aprBound, cmsWindow, compareWithBound, floorOfLower, iroot, logSquared, perfectPowerOvercount, schoenfeldDerivedWindow,
} from "../lib/riemann/research/consequences/bounds.ts";
import { ExactPrimes, hypothesisResultOf, jacobiBig, jacobiNumber, totient } from "../lib/riemann/research/consequences/common.ts";
import { boundedLeastNonResidue, eulerConfirms, forcedCandidate, forcedLimit, leastNonResidue, runNqrExperiment } from "../lib/riemann/research/consequences/nqr.ts";
import { runGapExperiment } from "../lib/riemann/research/consequences/gaps.ts";
import { leastPrimeInProgression, residuesFor, runAprExperiment } from "../lib/riemann/research/consequences/apr.ts";
import {
  H_APR_1_PROTOCOL, H_GAP_1_PROTOCOL, H_NQR_1_PROTOCOL, frozenScope, gapDevelopmentCheckpoints, scopeWithinFrozen,
} from "../lib/riemann/research/consequences/protocol.ts";
import { hypothesis } from "../lib/riemann/research/hypotheses.ts";
import { card } from "../lib/riemann/research/cards.ts";

const exact = new ExactPrimes(200_000);
const brutePrime = (n) => { if (n < 2) return false; for (let d = 2; d * d <= n; d++) if (n % d === 0) return false; return true; };

test("the frozen hypotheses exist as v1 P08 records with their cards, and their protocols keep development and held-out apart", () => {
  for (const [id, cardId] of [["H-NQR-1", "CARD-LLS-NQR"], ["H-GAP-1", "CARD-CMS-GAP"], ["H-APR-1", "CARD-LLS-AP"]]) {
    const h = hypothesis(id);
    assert.ok(h, id);
    assert.deepEqual([h.version, h.phase, h.lane, h.derivation], [1, "P08", "arithmetic", "conditional_algorithm_validation"]);
    assert.ok(h.notAClaimOf.some((s) => /faster/i.test(s)), `${id} says a bound is not a faster search`);
    const c = card(cardId);
    assert.ok(c && c.hypothesisIds.includes(id), cardId);
    assert.equal(c.decisionStatus, "provisional");
  }
  assert.ok(Math.max(...H_NQR_1_PROTOCOL.developmentBands) < Math.min(...H_NQR_1_PROTOCOL.heldOutBands));
  assert.ok(H_GAP_1_PROTOCOL.developmentCoverageMax <= H_GAP_1_PROTOCOL.heldOutMinExclusive);
  assert.ok(H_GAP_1_PROTOCOL.heldOutCoverageFrom > H_GAP_1_PROTOCOL.heldOutMinExclusive);
  assert.ok(Math.max(...gapDevelopmentCheckpoints()) <= H_GAP_1_PROTOCOL.developmentCoverageMax);
  assert.ok(H_APR_1_PROTOCOL.developmentMaxModulus <= H_APR_1_PROTOCOL.heldOutMinExclusive);
  for (const id of ["H-NQR-1", "H-GAP-1", "H-APR-1"]) for (const split of ["development", "held-out"]) {
    assert.equal(scopeWithinFrozen(id, split, frozenScope(id, split)), true);
    const f = frozenScope(id, split);
    assert.equal(scopeWithinFrozen(id, split, { ...f, samplesPerGroup: f.samplesPerGroup + 1 }), false, "a test budget can only narrow");
  }
});

test("Jacobi symbols agree with Euler's criterion; the least non-residue matches brute force for every prime below 20,000", () => {
  for (let q = 5; q < 20_000; q += 2) {
    if (!brutePrime(q)) continue;
    const r = leastNonResidue(BigInt(q));
    let n = 2;
    // brute force: a is a residue iff some x has x² ≡ a
    const squares = new Set();
    for (let x = 1; x < q; x++) squares.add((x * x) % q);
    while (squares.has(n)) n++;
    assert.equal(r.n, n, `q = ${q}`);
    assert.equal(r.steps, n - 1);
    assert.equal(eulerConfirms(BigInt(q), r.n), true);
    if (r.n + 1 < q) assert.equal(eulerConfirms(BigInt(q), r.n + 1), false, "Euler refuses a wrong answer");
    assert.equal(jacobiBig(BigInt(n), BigInt(q)), -1);
    assert.equal(jacobiNumber(n - 1 || 1, q), 1);
  }
});

test("the bounded search evaluates exactly the unbounded search's symbols and stops below (log q)²", () => {
  for (const q of [5, 7, 23, 71, 311, 479, 1559, 3191, 9_999_991]) {
    const a = leastNonResidue(BigInt(q));
    const b = boundedLeastNonResidue(BigInt(q));
    assert.equal(b.n, a.n, `q = ${q}`);
    assert.equal(b.steps, a.steps);
    assert.ok(BigInt(a.n) <= b.stop);
  }
});

test("certified comparisons: (log 5)² ≈ 2.59 decides 2 below and 3 at or above; an undecided case is never a pass", () => {
  assert.equal(compareWithBound(2, (p) => logSquared(5, p), true, [64]).verdict, "within_bound");
  assert.equal(compareWithBound(3, (p) => logSquared(5, p), true, [64]).verdict, "bound_violated");
  // log²(e^k)-like integers are not available, so force undecidability with a zero-precision ladder on a near tie.
  const c = compareWithBound(2, (p) => logSquared(5, p), true, [0]);
  assert.ok(["undecided", "within_bound"].includes(c.verdict));
  const near = compareWithBound(1, () => ({ lo: 0n, hi: 2n, prec: 0 }), true, [0]);
  assert.equal(near.verdict, "undecided", "an enclosure straddling the value is undecided, not a pass");
  // (log q)² enclosure contains the float value
  for (const q of [5, 97, 10_007, 2 ** 40 + 15]) {
    const I = logSquared(q, 64);
    const f = Math.log(q) ** 2;
    assert.ok(approx({ ...I, hi: I.lo }) <= f * (1 + 1e-12) && approx({ ...I, lo: I.hi }) >= f * (1 - 1e-12), `q = ${q}`);
  }
  assert.equal(floorOfLower(square(lnRational(1000, 1, 64))), 47n, "(log 1000)² ≈ 47.7");
});

test("forced-residue primes have every prime up to F as a quadratic residue, so n(q) > F", () => {
  const rng = new SplitMix64("forced-test");
  const big = new ExactPrimes(1_100_000); // √(2^40) < 1.1·10^6
  for (const bits of [32, 40]) {
    const { F, M } = forcedLimit(bits);
    assert.ok(M <= 2n ** BigInt(bits - H_NQR_1_PROTOCOL.forcedModulusHeadroomBits));
    let found = 0;
    for (let i = 0; i < 4000 && found < 3; i++) {
      const q = forcedCandidate(bits, rng);
      assert.equal(q.toString(2).length, bits);
      assert.equal(q % 8n, 1n);
      if (!big.isPrime(Number(q))) continue;
      found++;
      assert.ok(leastNonResidue(q).n > F, `q = ${q}, F = ${F}`);
    }
    assert.ok(found > 0, `a forced prime at ${bits} bits`);
  }
});

test("CMS window, perfect-power count and integer roots", () => {
  for (const [n, k] of [[0, 2], [1, 3], [15, 2], [16, 2], [17, 2], [26, 3], [27, 3], [2 ** 52, 2], [10 ** 14, 2], [10 ** 14, 7]]) {
    const r = iroot(n, k);
    assert.ok(BigInt(r) ** BigInt(k) <= BigInt(n) && BigInt(r + 1) ** BigInt(k) > BigInt(n), `${n}^(1/${k})`);
  }
  const brutePowers = (x, y) => { let c = 0; for (let m = x + 1; m <= y; m++) for (let k = 2; 2 ** k <= m; k++) { const r = iroot(m, k); if (r ** k === m) c++; } return c; };
  for (const [x, y] of [[74, 200], [1000, 1100], [4095, 4097], [100, 10_000]]) assert.equal(perfectPowerOvercount(x, y), brutePowers(x, y));
  const W4 = cmsWindow(4, 64);
  assert.ok(Math.abs(approx(W4) - (22 / 25) * 2 * Math.log(4)) < 1e-12);
  assert.equal(compareWithBound(1, (p) => cmsWindow(4, p), false, [64]).verdict, "within_bound");
});

test("the Schoenfeld-derived window certifies a prime in (x, x + h_S(x)] — checked against the next prime for every x in [74, 20,000]", () => {
  for (let x = 74; x <= 20_000; x += x < 2000 ? 1 : 97) {
    const d = schoenfeldDerivedWindow(x);
    let p = x + 1;
    while (!exact.isPrime(p)) p++;
    assert.ok(p - x <= d.h, `x = ${x}: next prime ${p} beyond h = ${d.h}`);
    // The defining inequality, re-evaluated in floating point with a margin (display check of the fixed point).
    const B = (y) => Math.sqrt(y) * Math.log(y) ** 2 / (8 * Math.PI);
    assert.ok(d.h + 1e-6 >= B(x) + B(x + d.h) + Math.log(x + d.h) * perfectPowerOvercount(x, x + d.h), `x = ${x}`);
    assert.ok(d.h >= 2 * approx(schoenfeldBound(x, 1, 64)));
  }
  assert.throws(() => schoenfeldDerivedWindow(73), RangeError);
});

test("H-NQR-1 development, narrowed: zero failures, every instance decided, Las Vegas and Bach ratios recorded, nothing decided", () => {
  const trials = [];
  const s = runNqrExperiment({ split: "development", scope: { exhaustiveLimit: 50_000, samplesPerGroup: 3 }, seed: "t", onTrial: (t) => trials.push(t) });
  assert.equal(s.stoppedBy, "completed");
  assert.equal(s.firstFailure, null);
  assert.equal(s.verdicts.within_bound, s.instances);
  assert.equal(s.trialsRun, trials.length);
  assert.equal(s.hypothesisResult, "inconclusive", "development decides nothing");
  const exhaustivePrimes = trials.filter((t) => t.unit === "block").reduce((n, t) => n + t.input.primes, 0);
  let pi = 0; for (let q = 5; q <= 50_000; q++) if (exact.isPrime(q)) pi++;
  assert.equal(exhaustivePrimes, pi, "every prime 5 ≤ q ≤ 50,000 once");
  const samples = trials.filter((t) => t.unit === "instance");
  assert.equal(samples.length, 2 * 2 * 3);
  for (const t of samples) {
    assert.equal(t.correctness.detail.euler, true);
    assert.equal(t.correctness.detail.boundedAgreesWithUnbounded, true);
    assert.ok(t.observed.lasVegasSymbols >= 1);
    assert.ok(t.bounds.ratioApprox > 0 && t.bounds.ratioApprox < 1);
  }
  assert.ok(s.groups.every((g) => g.maxRatioApprox < 1));
});

test("H-GAP-1 development, narrowed: coverage of every real x in [4, 10^5] and checkpoints, zero failures", () => {
  const trials = [];
  const s = runGapExperiment({ split: "development", scope: { exhaustiveLimit: 100_000, samplesPerGroup: 1200 }, onTrial: (t) => trials.push(t) });
  assert.equal(s.firstFailure, null);
  assert.equal(s.stoppedBy, "completed");
  assert.equal(s.verdicts.within_bound, s.instances);
  const pairs = trials.filter((t) => t.unit === "block").reduce((n, t) => n + t.input.consecutivePrimePairs, 0);
  let pi = 0; for (let n = 5; n <= 100_000; n++) if (exact.isPrime(n)) pi++;
  // pairs (4, 5], (5, 7], …, (p_last ≤ 10^5, next]: one per prime ≥ 5 up to the first prime above 10^5.
  assert.equal(pairs, pi + 1);
  const maxGap = Math.max(...trials.filter((t) => t.unit === "block").map((t) => t.observed.maxGap));
  assert.equal(maxGap, 72, "the largest prime gap below 10^5 (31397 → 31469)");
  const cps = trials.filter((t) => t.unit === "instance");
  assert.equal(cps.length, 1200);
  for (const t of cps) {
    let p = t.input.x; while (!exact.isPrime(p)) p++;
    assert.equal(t.observed.nextPrime, p);
    if (t.input.x >= 74) assert.ok(t.observed.gapStrict <= t.bounds.derivedWindow);
  }
});

test("H-APR-1 development, narrowed: every least prime in every progression mod q ≤ 60 equals brute force and is within the bound", () => {
  const trials = [];
  const s = runAprExperiment({ split: "development", scope: { exhaustiveLimit: 60, samplesPerGroup: 0 }, onTrial: (t) => trials.push(t) });
  assert.equal(s.firstFailure, null);
  assert.equal(trials.length, 57);
  for (const t of trials) {
    const q = t.input.q;
    assert.equal(t.input.phi, [...Array(q).keys()].filter((a) => a > 0 && gcd(a, q) === 1).length);
    let maxP = 0;
    for (const a of residuesFor(q, t.input.phi, Infinity, "x")) {
      let n = a; while (!brutePrime(n)) n += q;
      maxP = Math.max(maxP, n);
      assert.equal(leastPrimeInProgression(a, q, exact).p, n);
    }
    assert.equal(t.observed.maxLeastPrime, maxP, `q = ${q}`);
    assert.equal(t.correctness.worst, "within_bound");
  }
  assert.equal(totient(1_000_000), 400_000);
});

function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }

test("MUTATIONS: a mis-transcribed constant is caught by the same checks (22/25 → 2/25; (log q)² → (log q)²/8; φ(q) → φ(q)/40)", () => {
  // CMS window with numerator 2: some gap below 10^4 exceeds it.
  let caught = false;
  for (let x = 4; x < 10_000 && !caught; x++) {
    let p = x; while (!exact.isPrime(p)) p++;
    if (compareWithBound(p - x, (prec) => cmsWindow(x, prec, 2, 25), false, [64]).verdict === "bound_violated") caught = true;
  }
  assert.ok(caught, "a 2/25 window is refuted inside the development range");
  // n(q) < (log q)²/8 fails for some prime below 10^4.
  caught = false;
  for (let q = 5; q < 10_000 && !caught; q++) {
    if (!exact.isPrime(q)) continue;
    const n = leastNonResidue(BigInt(q)).n;
    if (compareWithBound(n, (p) => { const I = logSquared(q, p); return { lo: I.lo / 8n, hi: I.hi / 8n + 1n, prec: p }; }, true, [64]).verdict === "bound_violated") caught = true;
  }
  assert.ok(caught, "(log q)²/8 is refuted inside the development range");
  // (φ(q)·log q)² / 1600 is refuted for some small modulus.
  caught = false;
  for (let q = 4; q <= 200 && !caught; q++) {
    const phi = totient(q);
    for (const a of residuesFor(q, phi, Infinity, "x")) {
      const P = leastPrimeInProgression(a, q, exact).p;
      if (compareWithBound(P, (prec) => { const I = aprBound(q, phi, prec); return { lo: I.lo / 1600n, hi: I.hi / 1600n + 1n, prec }; }, false, [64]).verdict === "bound_violated") { caught = true; break; }
    }
  }
  assert.ok(caught, "a 40× too small φ factor is refuted inside the development range");
});

test("the frozen verdict word: development never decides; only a complete frozen held-out run with every instance within is supported", () => {
  const ok = { within_bound: 5, bound_violated: 0, undecided: 0, method_disagreement: 0 };
  assert.equal(hypothesisResultOf("development", true, "completed", ok), "inconclusive");
  assert.equal(hypothesisResultOf("held-out", true, "completed", ok), "supported");
  assert.equal(hypothesisResultOf("held-out", false, "completed", ok), "inconclusive", "a test budget never supports");
  assert.equal(hypothesisResultOf("held-out", true, "wall_budget", ok), "inconclusive");
  assert.equal(hypothesisResultOf("held-out", true, "completed", { ...ok, undecided: 1 }), "inconclusive");
  assert.equal(hypothesisResultOf("held-out", true, "first_failure", { ...ok, bound_violated: 1 }), "not_supported");
  assert.equal(hypothesisResultOf("held-out", true, "first_failure", { ...ok, method_disagreement: 1 }), "not_supported");
});
