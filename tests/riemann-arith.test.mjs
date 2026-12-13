// P08 certified arithmetic (H-ARITH-1): interval soundness against independently known constants, directed
// rounding invariants, the ψ(x)/π(x) control, Schoenfeld containment, and deliberate-mutation proofs that these
// tests reach the guards they claim to hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import * as I from "../lib/riemann/research/arith/interval.ts";
import { primeCount, psiAt, psiPerPrime, primesUpTo, sweepPsi } from "../lib/riemann/research/arith/psi.ts";
import { checkBlock, checkEnclosure, schoenfeldBound } from "../lib/riemann/research/arith/schoenfeld.ts";
import { developmentGrid, heldOutSample, H_ARITH_1_PROTOCOL } from "../lib/riemann/research/arith/protocol.ts";
import { runArithExperiment } from "../lib/riemann/research/arith/experiment.ts";
import { PRIME_COUNTS } from "../lib/riemann/sources/reference-data.ts";

const ARITH_DIR = path.resolve(import.meta.dirname, "../lib/riemann/research/arith");

// 50-decimal TRUNCATIONS (not roundings) of the constants, so the true value c satisfies d ≤ c < d + 10^-50.
// Sources: OEIS A002162 (ln 2), A000796 (π), A002392 (ln 10); cross-read against Python's decimal module
// (Decimal(2).ln(), Decimal(10).ln() at 60 digits) on 2026-12-01.
const KNOWN = {
  ln2: "0.69314718055994530941723212145817656807550013436025",
  pi: "3.14159265358979323846264338327950288419716939937510",
  ln10: "2.30258509299404568401799145468436420760110148862877",
};

/** A sound enclosure must meet the window [d, d + 10^-50] that holds the true constant. */
function meetsTruncationWindow(iv, digits) {
  const { n, d } = I.parseDecimal(digits);
  const s = BigInt(iv.prec);
  // iv.lo·2^-p ≤ (n+1)/d  and  iv.hi·2^-p ≥ n/d
  return iv.lo * d <= (n + 1n) << s && iv.hi * d >= n << s;
}

const enclosures = (I_) => ({ ln2: (p) => I_.ln2(p), pi: (p) => I_.pi(p), ln10: (p) => I_.lnRational(10, 1, p) });

test("ln 2, π and ln 10 enclosures contain the known 50-digit values at every precision", () => {
  for (const prec of [8, 16, 32, 53, 64, 100, 128, 166, 200, 256]) {
    for (const [name, f] of Object.entries(enclosures(I))) {
      const iv = f(prec);
      assert.ok(iv.lo <= iv.hi, `${name}@${prec}: lo > hi`);
      assert.ok(meetsTruncationWindow(iv, KNOWN[name]), `${name}@${prec} misses the known value: ${JSON.stringify(I.toDecimalBounds(iv, 55))}`);
    }
  }
  // At 200 bits the enclosure is far narrower than the 10^-50 window, so containment is a strong check.
  const w = I.ln2(200);
  assert.ok(Number(w.hi - w.lo) <= 4, "ln 2 at 200 bits is at most a few ulps wide");
});

test("directed rounding: lo ≤ hi everywhere and enclosure width shrinks as precision rises", () => {
  const widthAt = (iv) => ({ num: iv.hi - iv.lo, prec: iv.prec });
  for (const f of [I.ln2, I.pi, (p) => I.lnRational(10, 1, p), (p) => I.sqrt(I.fromInteger(2, p)), (p) => I.lnRational(355, 113, p)]) {
    let prev = null;
    for (const prec of [16, 32, 64, 128, 256]) {
      const iv = f(prec);
      assert.ok(iv.lo <= iv.hi);
      const cur = widthAt(iv);
      if (prev) {
        // cur.num·2^-cur.prec < prev.num·2^-prev.prec, compared exactly
        assert.ok(cur.num << BigInt(prev.prec) < (prev.num === 0n ? 1n : prev.num) << BigInt(cur.prec), `width did not shrink at ${prec}`);
      }
      prev = cur;
    }
  }
});

test("field operations, sqrt and ln contain the exact results for random rationals", () => {
  let seed = 12345;
  const rnd = (m) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m; };
  for (let i = 0; i < 300; i++) {
    const an = BigInt(rnd(20000) - 10000), ad = BigInt(rnd(999) + 1);
    const bn = BigInt(rnd(20000) - 10000) || 7n, bd = BigInt(rnd(999) + 1);
    const p = [8, 24, 64][i % 3];
    const A = I.fromRational(an, ad, p), B = I.fromRational(bn, bd, p);
    assert.ok(I.containsRational(I.add(A, B), an * bd + bn * ad, ad * bd));
    assert.ok(I.containsRational(I.sub(A, B), an * bd - bn * ad, ad * bd));
    assert.ok(I.containsRational(I.mul(A, B), an * bn, ad * bd));
    const q = I.div(A, B);
    const qn = an * bd, qd = ad * bn;
    assert.ok(qd > 0n ? I.containsRational(q, qn, qd) : I.containsRational(q, -qn, -qd));
    if (an > 0n) {
      const s = I.sqrt(A);
      // s.lo² ≤ a·2^{2p} ≤ s.hi² with a = an/ad
      const two = BigInt(2 * p);
      assert.ok(s.lo * s.lo * ad <= an << two && an << two <= s.hi * s.hi * ad);
      // ln(a) + ln(1/a) ∋ 0
      const z = I.add(I.lnRational(an, ad, p), I.lnRational(ad, an, p));
      assert.ok(z.lo <= 0n && z.hi >= 0n);
    }
  }
  // ln(2^k) overlaps k·ln 2 and ln(xy) overlaps ln x + ln y
  const p = 96;
  for (const k of [1, 5, 64, 200]) {
    const a = I.lnRational(1n << BigInt(k), 1n, p), b = I.mulInt(I.ln2(p), k);
    assert.ok(a.lo <= b.hi && b.lo <= a.hi);
  }
  const lx = I.lnRational(1234567, 1000, p), ly = I.lnRational(987, 65, p), lxy = I.lnRational(1234567n * 987n, 65000n, p);
  const sum = I.add(lx, ly);
  assert.ok(sum.lo <= lxy.hi && lxy.lo <= sum.hi);
  // display sanity only (never a certified decision)
  for (const x of [1.5, 3, 1e6, 1e15]) assert.ok(Math.abs(I.approx(I.lnRational(BigInt(Math.round(x * 2)), 2n, 64)) - Math.log(x)) < 1e-12 * Math.max(1, Math.log(x)));
});

test("ψ(x) enclosure agrees with a naive float reference for small x and is tight", () => {
  const ref = (x) => {
    let s = 0;
    for (const p of primesUpTo(x)) for (let q = p; q <= x; q *= p) s += Math.log(p);
    return s;
  };
  for (const x of [1, 2, 3, 10, 73, 74, 100, 997, 2000, 4096]) {
    const { psi } = psiAt(x, { perEventUpTo: 0, chunkBits: 128 });
    assert.ok(Math.abs(I.approx(psi) - ref(x)) < 1e-9 * Math.max(1, x), `ψ(${x})`);
    assert.ok(psi.hi - psi.lo < 1n << 24n, `ψ(${x}) enclosure too wide at 64 bits`);
  }
});

test("the chunked sweep and the per-prime definition overlap, for several chunkings", () => {
  for (const x of [100, 10_007, 65_536, 200_000]) {
    const def = psiPerPrime(x);
    for (const opts of [{ chunkBits: 64 }, { chunkBits: 1024 }, { chunkBits: 8192, perEventUpTo: 5000 }, { segmentSize: 1024 }]) {
      const s = psiAt(x, opts).psi;
      assert.ok(s.lo <= def.hi && def.lo <= s.hi, `ψ(${x}) routes disagree with ${JSON.stringify(opts)}`);
    }
  }
});

test("exact π(10^k), k = 1..6, matches the reference table; sweep checkpoints match isolated counts", () => {
  for (const row of PRIME_COUNTS.values.filter((r) => r.exponent <= 6)) {
    assert.equal(String(primeCount(10 ** row.exponent)), row.count);
  }
  const pts = [10, 100, 1000, 7919, 7920, 10_000, 99_991, 100_000];
  const seen = [];
  sweepPsi({ limit: 100_000, points: pts, segmentSize: 4096, onPoint: (r) => { seen.push([r.x, r.primeCount, r.psi]); } });
  assert.deepEqual(seen.map((s) => s[0]), pts);
  for (const [x, pc, psi] of seen) {
    assert.equal(pc, primeCount(x));
    const iso = psiAt(x).psi;
    assert.ok(iso.lo <= psi.hi && psi.lo <= iso.hi, `checkpoint ψ(${x}) disagrees with an isolated computation`);
  }
});

// The Schoenfeld grid up to 10^6: every integer 74..3000 plus a log grid. Any violation is a transcription error
// or a bug — NEVER a counterexample claim — and must stop the work and be reported.
function schoenfeldGrid() {
  const pts = new Set([2, 50, 73]);
  for (let x = 74; x <= 3000; x++) pts.add(x);
  for (let i = 0; i <= 400; i++) pts.add(Math.round(3000 * Math.pow(1_000_000 / 3000, i / 400)));
  pts.add(1_000_000);
  return [...pts].sort((a, b) => a - b);
}

function runGrid(checkEnclosureFn, checkBlockFn, sweepFn, limit = 1_000_000) {
  const verdicts = {};
  const notContained = [];
  const blocks = { certified: 0, indeterminate: 0, out_of_scope: 0 };
  sweepFn({
    limit,
    points: schoenfeldGrid().filter((x) => x <= limit),
    perEventUpTo: 20_000,
    onPoint: (r) => {
      const c = checkEnclosureFn(r.x, { psi: r.psi });
      verdicts[c.verdict] = (verdicts[c.verdict] ?? 0) + 1;
      if (c.verdict !== "contained" && c.verdict !== "out_of_scope") notContained.push([r.x, c.verdict, c.theoremAtX]);
      if (c.verdict === "contained") assert.equal(c.theoremAtX, "holds", `x=${r.x}: contained but theorem not certified`);
    },
    onBlock: (b) => { blocks[checkBlockFn(b).verdict]++; },
  });
  return { verdicts, notContained, blocks };
}

test("Schoenfeld: the certified interval contains ψ(x) on the whole grid up to 10^6, and every real-x block is certified", () => {
  const { verdicts, notContained, blocks } = runGrid(checkEnclosure, checkBlock, sweepPsi);
  assert.deepEqual(notContained, [], `STOP — Schoenfeld containment failed (transcription error or bug, not a counterexample): ${JSON.stringify(notContained.slice(0, 10))}`);
  assert.equal(verdicts.out_of_scope, 3, "x = 2, 50, 73 are below 73.2");
  assert.ok(verdicts.contained > 3300);
  assert.equal(blocks.indeterminate, 0, "every block of [73.2, 10^6] certified");
  assert.ok(blocks.certified > 2000);
});

test("Schoenfeld bound: outward enclosure, scope boundary at 73.2, and widths", () => {
  for (const x of [74, 100, 1e4, 1e6, 1e7]) {
    const B = schoenfeldBound(x, 1, 64);
    const f = Math.sqrt(x) * Math.log(x) ** 2 / (8 * Math.PI);
    assert.ok(Math.abs(I.approx(B) - f) < 1e-9 * f);
    assert.ok(B.lo <= B.hi);
  }
  assert.equal(checkEnclosure(73).verdict, "out_of_scope");
  assert.equal(checkEnclosure(74).verdict, "contained");
  assert.throws(() => schoenfeldBound(1, 2), RangeError);
  // B at the threshold itself (rational 366/5) is enclosed exactly like an integer argument.
  const Bt = schoenfeldBound(366, 5, 64);
  assert.ok(Math.abs(I.approx(Bt) - Math.sqrt(73.2) * Math.log(73.2) ** 2 / (8 * Math.PI)) < 1e-9);
});

test("frozen H-ARITH-1 protocol: grids are deterministic, split-disjoint and inside their ranges", () => {
  const dev = developmentGrid();
  assert.ok(dev.every((x) => x <= H_ARITH_1_PROTOCOL.developmentMax));
  assert.equal(dev[dev.length - 1], 10_000_000);
  const ho = heldOutSample();
  assert.deepEqual(ho, heldOutSample(), "held-out sample is a pure function of the frozen seed");
  assert.ok(ho.every((x) => x > 10_000_000 && x <= 1_000_000_000));
  assert.equal(ho[ho.length - 1], 1_000_000_000);
  assert.deepEqual(heldOutSample(8).filter((x) => x !== 1e9).every((x) => ho.includes(x)), true, "a smaller budget runs a prefix of the same sample");
});

test("a small experiment run records correctness before cost and certifies everything", () => {
  const trials = [];
  const s = runArithExperiment({ split: "development", pointsOverride: [50, 74, 75, 1000, 30_000], onTrial: (t) => trials.push(t) });
  assert.equal(s.stoppedBy, "completed");
  assert.deepEqual(s.verdicts, { out_of_scope: 1, contained: 4 });
  assert.equal(s.coverage.indeterminate, 0);
  assert.deepEqual(Object.keys(trials[1]).indexOf("correctness") < Object.keys(trials[1]).indexOf("cost"), true);
});

// ---------------------------------------------------------------------------------------------------------------
// Deliberate mutations: copy the sources to a temp dir, change one token, import, and show the tests fail.
// ---------------------------------------------------------------------------------------------------------------

async function importMutated(mutations) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-arith-mutant-"));
  mkdirSync(path.join(dir, "arith"));
  mkdirSync(path.join(dir, "primality"));
  for (const f of ["interval.ts", "psi.ts", "schoenfeld.ts"]) {
    let src = readFileSync(path.join(ARITH_DIR, f), "utf8");
    for (const [file, from, to] of mutations) {
      if (file !== f) continue;
      assert.ok(src.includes(from), `mutation target not found in ${f}: ${from}`);
      src = src.split(from).join(to);
    }
    writeFileSync(path.join(dir, "arith", f), src);
  }
  const mod = {
    I: await import(pathToFileURL(path.join(dir, "arith", "interval.ts")).href),
    psi: await import(pathToFileURL(path.join(dir, "arith", "psi.ts")).href),
    S: await import(pathToFileURL(path.join(dir, "arith", "schoenfeld.ts")).href),
  };
  return { mod, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("MUTATION: rounding upper endpoints DOWN (inward) is caught by the known-constant soundness test", async () => {
  const { mod, cleanup } = await importMutated([["interval.ts", "return -((-a) >> BigInt(k));", "return a >> BigInt(k);"]]);
  try {
    let caught = 0;
    for (const prec of [16, 32, 53, 64, 128]) {
      for (const [name, f] of Object.entries(enclosures(mod.I))) {
        let iv;
        try { iv = f(prec); } catch { caught++; continue; } // inverted interval refused by the lo ≤ hi invariant
        if (!meetsTruncationWindow(iv, KNOWN[name])) caught++;
      }
    }
    assert.ok(caught > 0, "the inward-rounding mutant passed every soundness check; the test does not reach the rounding");
  } finally { cleanup(); }
});

test("MUTATION: a transcription error in the constant (8π → 16π) is caught by the containment grid", async () => {
  const { mod, cleanup } = await importMutated([["schoenfeld.ts", "export const SCHOENFELD_PI_MULTIPLIER = 8;", "export const SCHOENFELD_PI_MULTIPLIER = 16;"]]);
  try {
    const { notContained } = runGrid(mod.S.checkEnclosure, mod.S.checkBlock, mod.psi.sweepPsi, 20_000);
    assert.ok(notContained.length > 0, "the 16π mutant was contained everywhere; the grid cannot see a constant error");
    assert.ok(notContained.some(([, v]) => v === "violated"));
  } finally { cleanup(); }
});

test("FINDING: inward rounding of B itself is invisible to the containment grid (slack dwarfs rounding)", async () => {
  // Swap the candidate to use B's LOWER endpoint (inward) — the grid still passes, which is why rounding soundness
  // is held by the constant tests above, not by containment.
  const { mod, cleanup } = await importMutated([["schoenfeld.ts", "const candidate: Interval = { lo: X - B.hi, hi: X + B.hi, prec };", "const candidate: Interval = { lo: X - B.lo, hi: X + B.lo, prec };"]]);
  try {
    const { notContained } = runGrid(mod.S.checkEnclosure, mod.S.checkBlock, mod.psi.sweepPsi, 20_000);
    assert.deepEqual(notContained, []);
  } finally { cleanup(); }
});

// ---------------------------------------------------------------------------------------------------------------
// Algorithm cards: they reference real catalog statements and frozen hypotheses, and never overclaim.
// ---------------------------------------------------------------------------------------------------------------
import { CARDS, CARD_DECISIONS } from "../lib/riemann/research/cards.ts";
import { THEOREMS } from "../lib/riemann/sources/theorems.ts";
import { HYPOTHESES } from "../lib/riemann/research/hypotheses.ts";

test("algorithm cards name catalog theorems and frozen hypotheses, and keep unverified items visible", () => {
  const names = new Set(THEOREMS.map((t) => t.name));
  assert.equal(new Set(CARDS.map((c) => c.cardId)).size, CARDS.length);
  for (const c of CARDS) {
    assert.ok(CARD_DECISIONS.includes(c.decision), `${c.cardId} decision`);
    assert.notEqual(c.decision, "proof_derived_candidate", "no card here derives an algorithm from the proof");
    for (const s of c.sourceStatements) assert.ok(names.has(s.theoremName), `${c.cardId}: ${s.theoremName} is not in the catalog`);
    for (const row of c.hypothesisMapping) for (const t of row.providedBy) assert.ok(names.has(t), `${c.cardId}: mapping cites ${t}`);
    for (const h of c.hypothesisIds) assert.ok(HYPOTHESES.some((x) => x.hypothesisId === h && x.phase === "P08"), `${c.cardId}: ${h}`);
    assert.ok(c.citations.length > 0 && c.citations.every((x) => ["catalog", "read-in-repository", "unverified citation"].includes(x.status)));
    assert.ok(c.priorConditionalResult === null || c.citations.some((x) => x.id === c.priorConditionalResult.citationId));
    assert.ok(c.decisionDoesNotMean.length > 0 && c.openObligations.length > 0 && c.pseudocode.length > 0);
    if (c.effectiveConstants.some((k) => k.status === "unverified citation")) assert.equal(c.decisionStatus, "provisional", `${c.cardId}: an unverified constant cannot carry a final decision`);
  }
  const mb = CARDS.find((c) => c.cardId === "CARD-MILLER-BACH");
  // P08-T02: a broader ERH/GRH requirement (Dedekind/Hecke) is never marked discharged by Dirichlet GRH alone.
  assert.ok(mb.hypothesisMapping.some((r) => /Dedekind/.test(r.required) && r.match === "not_covered" && r.providedBy.length === 0));
  assert.ok(mb.citations.find((x) => x.id === "bach-1990").status === "unverified citation");
  const sch = CARDS.find((c) => c.cardId === "CARD-SCHOENFELD-INTERVAL");
  assert.ok(sch.sourceStatements.some((s) => s.theoremName === "schoenfeld_strict_bound"));
});
