// P09 Part A — local zeta zeros: two independent evaluators agree within their stated bounds, the first ten computed
// ordinates match the published 12-decimal truncations, N(100) = 29 by both the count formula and the zeros found,
// the provider writes its outputs, and deliberate mutations show that these tests reach the constants and the
// count check they claim to hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { thetaAsymptotic, thetaStirling } from "../lib/riemann/research/zeta/theta.ts";
import { zetaEM, hardyZEM } from "../lib/riemann/research/zeta/euler-maclaurin.ts";
import { hardyZRS, psiDerivative, GABCKE_D } from "../lib/riemann/research/zeta/riemann-siegel.ts";
import { countZerosUpTo, findZeros, gramPoint } from "../lib/riemann/research/zeta/zeros.ts";
import { ZETA_ZERO_ORDINATES } from "../lib/riemann/sources/reference-data.ts";

const ZETA_DIR = fileURLToPath(new URL("../lib/riemann/research/zeta", import.meta.url));
const PROVIDER = fileURLToPath(new URL("../scripts/riemann/providers/zeta-provider.mjs", import.meta.url));
const NODE_FLAGS = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];

test("θ: the Stirling and asymptotic implementations agree to 1e-10 where both apply", () => {
  for (const t of [200, 300, 777.7, 1000, 1419.42, 5000]) {
    const a = thetaStirling(t).theta;
    const b = thetaAsymptotic(t).theta;
    assert.ok(Math.abs(a - b) < 1e-10 * Math.max(1, Math.abs(a)) + 1e-10, `θ(${t}): ${a} vs ${b}`);
  }
  // θ(g_n) = nπ by definition; the known first Gram point g_0 ≈ 17.8455995404 (Edwards §6.5).
  assert.ok(Math.abs(gramPoint(0) - 17.8455995404) < 1e-9, `g_0 = ${gramPoint(0)}`);
  assert.ok(gramPoint(-1) < gramPoint(0) && gramPoint(0) < gramPoint(1));
});

test("Ψ: the BigInt-generated Taylor series reproduces the closed form and its derivative", () => {
  for (const p of [0.05, 0.1, 0.3, 0.45, 0.5, 0.6, 0.7, 0.9, 0.99]) {
    const direct = Math.cos(2 * Math.PI * (p * p - p - 1 / 16)) / Math.cos(2 * Math.PI * p);
    assert.ok(Math.abs(psiDerivative(0, p) - direct) < 1e-13, `Ψ(${p})`);
  }
  const h = 1e-5;
  for (const p of [0.2, 0.35, 0.65]) {
    for (const j of [0, 1, 2, 5, 8]) {
      const fd = (psiDerivative(j, p + h) - psiDerivative(j, p - h)) / (2 * h);
      const scale = Math.max(1, Math.abs(fd));
      assert.ok(Math.abs(psiDerivative(j + 1, p) - fd) < 1e-6 * scale, `Ψ^(${j + 1})(${p}) vs finite difference`);
    }
  }
});

test("Euler–Maclaurin: ζ(2) = π²/6 and Im(e^{iθ}ζ(½+it)) vanishes", () => {
  const z2 = zetaEM(2, 0);
  assert.ok(Math.abs(z2.re - Math.PI ** 2 / 6) < 1e-14 && Math.abs(z2.im) < 1e-15);
  for (const t of [14, 50, 123.4, 500]) assert.ok(hardyZEM(t).imaginaryResidue < 1e-10, `imaginary residue at ${t}`);
});

test("Riemann–Siegel C0..C4 agrees with Euler–Maclaurin within Gabcke's bound, and each correction term helps", () => {
  for (const t of [200, 250.5, 333.3, 500, 1000, 1419.3]) {
    const rs = hardyZRS(t);
    const em = hardyZEM(t);
    const emErr = em.truncationBound + em.roundingEstimate + em.imaginaryResidue;
    const diff = Math.abs(rs.z - em.z);
    assert.ok(diff <= rs.truncationBound + rs.roundingEstimate + emErr, `t=${t}: |RS−EM| = ${diff} > bound`);
    // the partial sums must each respect their own Gabcke bound d_K t^{-(2K+3)/4} (up to the EM error)
    for (let K = 0; K <= 4; K++) {
      const e = Math.abs(rs.partials[K] - em.z);
      assert.ok(e <= GABCKE_D[K] * Math.pow(t, -(2 * K + 3) / 4) + rs.roundingEstimate + emErr, `t=${t}, K=${K}: ${e}`);
    }
    assert.ok(Math.abs(rs.partials[4] - em.z) < Math.abs(rs.partials[0] - em.z), `t=${t}: corrections do not help`);
  }
  assert.throws(() => hardyZRS(150), /Gabcke regime/);
});

test("the first ten computed ordinates agree with the published 12-decimal truncations", () => {
  const res = findZeros({ t0: 10, t1: 52, independentCheck: false });
  assert.equal(res.indexOffset.N, 0);
  assert.equal(res.zeros.length, 10);
  for (const row of ZETA_ZERO_ORDINATES.values) {
    const z = res.zeros[row.index - 1];
    assert.equal(z.index, row.index);
    assert.ok(z.separated, `zero ${row.index} not separated`);
    assert.ok(z.uncertainty < 2.5e-12, `zero ${row.index}: uncertainty ${z.uncertainty} too large for a 12-decimal check`);
    const ref = Number(row.ordinate); // truncation: the true value is in [ref, ref + 1e-12)
    assert.ok(z.hi >= ref && z.lo < ref + 1e-12, `zero ${row.index}: [${z.lo}, ${z.hi}] misses [${row.ordinate}, +1e-12)`);
    // and the reference is not merely "near": truncating our midpoint at 12 decimals differs by at most one unit
    assert.ok(Math.abs(Math.trunc(z.t * 1e12) - Math.trunc(ref * 1e12 + 0.5)) <= 1, `zero ${row.index} 12-decimal digits`);
  }
});

test("N(100) = 29 (Odlyzko's tables / LMFDB) by the count formula AND by the zeros found", () => {
  const c = countZerosUpTo(100);
  assert.equal(c.N, 29);
  assert.ok(!c.unresolved && c.distanceToInteger < 1e-6);
  const res = findZeros({ t0: 10, t1: 110, checkHeights: [100], independentCheck: false });
  const at100 = res.checks.find((x) => x.T === 100);
  assert.ok(at100, "the T = 100 check was not placed");
  assert.equal(at100.formula.N, 29);
  assert.equal(at100.found, 29);
  assert.equal(res.mismatches.length, 0);
  assert.equal(res.zeros.filter((z) => z.t < 100).length, 29);
});

test("Riemann–Siegel zeros above t = 200 are separated and confirmed by the independent evaluator", () => {
  const res = findZeros({ t0: 195, t1: 260, independentCheck: true });
  // The index offset N(195) from the count formula must equal the zeros a search from t = 10 finds below 195.
  const below = findZeros({ t0: 10, t1: 195, independentCheck: false });
  assert.equal(res.indexOffset.N, below.zeros.length);
  assert.equal(res.zeros[0].index, below.zeros.length + 1);
  assert.ok(res.zeros.length > 20);
  assert.equal(res.mismatches.length, 0);
  assert.equal(res.independentDisagreements, 0);
  assert.ok(res.zeros.every((z) => z.separated));
  assert.ok(res.zeros.filter((z) => z.method === "riemann-siegel").every((z) => z.independentCheck === "agree"));
});

// ---------------------------------------------------------------------------------------------------------------
// Deliberate mutations
// ---------------------------------------------------------------------------------------------------------------

async function importMutated(file, from, to, modules) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-zeta-mutant-"));
  const z = path.join(dir, "zeta");
  cpSync(ZETA_DIR, z, { recursive: true });
  const p = path.join(z, file);
  const src = readFileSync(p, "utf8");
  assert.ok(src.includes(from), `mutation target not found in ${file}: ${from}`);
  writeFileSync(p, src.split(from).join(to));
  const out = {};
  for (const m of modules) out[m] = await import(pathToFileURL(path.join(z, `${m}.ts`)).href);
  return { mod: out, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("MUTATION: a wrong C1 constant (96π² → 69π²) is caught by the Riemann–Siegel/Euler–Maclaurin comparison", async () => {
  const { mod, cleanup } = await importMutated("riemann-siegel.ts", "-d(3) / (96 * pi2)", "-d(3) / (69 * pi2)", ["riemann-siegel", "euler-maclaurin"]);
  try {
    let caught = 0;
    for (const t of [200, 250.5, 333.3, 500, 1000]) {
      const rs = mod["riemann-siegel"].hardyZRS(t);
      const em = mod["euler-maclaurin"].hardyZEM(t);
      if (Math.abs(rs.z - em.z) > rs.truncationBound + rs.roundingEstimate + em.truncationBound + em.roundingEstimate) caught++;
    }
    assert.ok(caught > 0, "the mutated constant passed the comparison; the test does not reach C1");
  } finally { cleanup(); }
});

test("MUTATION: a search that skips zeros is REPORTED as a count mismatch, not papered over", async () => {
  const { mod, cleanup } = await importMutated("zeros.ts", "const step = Math.PI / (G * Math.max(thetaPrimeApprox(t), 0.1));", "const step = (12 * Math.PI) / (G * Math.max(thetaPrimeApprox(t), 0.1));", ["zeros"]);
  try {
    const res = mod.zeros.findZeros({ t0: 10, t1: 300, gridPerGram: 4, checkEvery: 10, independentCheck: false });
    assert.ok(res.mismatches.length > 0, "a grid three Gram intervals wide found every zero or hid the shortfall");
    assert.ok(res.mismatches.every((m) => m.mismatch > 0), "a mismatch must show MISSING zeros (formula N > found)");
  } finally { cleanup(); }
});

test("MUTATION: dropping the +1 from the Riemann–von Mangoldt count breaks N(100) = 29", async () => {
  const { mod, cleanup } = await importMutated("zeros.ts", "theta(T).theta / Math.PI + 1 + S", "theta(T).theta / Math.PI + S", ["zeros"]);
  try {
    assert.notEqual(mod.zeros.countZerosUpTo(100).N, 29);
  } finally { cleanup(); }
});

// ---------------------------------------------------------------------------------------------------------------
// The provider
// ---------------------------------------------------------------------------------------------------------------

function runProvider(job) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-zeta-provider-"));
  writeFileSync(path.join(dir, "zeta.json"), JSON.stringify(job));
  const r = spawnSync(process.execPath, [...NODE_FLAGS, PROVIDER, "--attempt-dir", dir], { encoding: "utf8", timeout: 60_000, env: { PATH: process.env.PATH } });
  return { dir, r };
}
const JOB = {
  schema: "riemann-zeta-job/v1",
  runLabel: "test",
  implementationCommit: null,
  t0: 10,
  t1: 240,
  maxZeros: null,
  gridPerGram: 16,
  checkHeights: [100],
  budget: { maxWallSeconds: 60, maxRssBytes: 256 * 1024 * 1024, maxOutputBytes: 16 * 1024 * 1024 },
};

test("provider: writes zeros.ndjson, report.json and result.json with matching counts", () => {
  const { dir, r } = runProvider(JOB);
  try {
    assert.equal(r.status, 0, r.stderr);
    const result = JSON.parse(readFileSync(path.join(dir, "result.json"), "utf8"));
    assert.equal(result.ok, true);
    const zeros = readFileSync(path.join(dir, "zeros.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const report = JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8"));
    assert.equal(zeros.length, result.zeroCount);
    assert.equal(report.counts.zerosReported, zeros.length);
    assert.equal(report.counts.mismatches.length, 0);
    assert.equal(report.accuracy.reference.agree, 10);
    assert.ok(report.counts.checks.some((c) => c.T === 100 && c.found === 29 && c.formula.N === 29));
    assert.deepEqual(zeros.map((z) => z.index), zeros.map((_z, i) => i + 1));
    assert.match(report.method.errorBound, /unverified/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("provider: refuses an unknown descriptor field (exit 2) and writes no zeros", () => {
  const { dir, r } = runProvider({ ...JOB, extra: 1 });
  try {
    assert.equal(r.status, 2);
    const result = JSON.parse(readFileSync(path.join(dir, "result.json"), "utf8"));
    assert.equal(result.code, "SPEC_INVALID");
    assert.throws(() => readFileSync(path.join(dir, "zeros.ndjson")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
