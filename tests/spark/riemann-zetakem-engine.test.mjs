// H-CRYPTO-2 / H-ZK-1 measurement engine (lib/riemann/research/zetakem/): samplers, features on known fields, the
// chi-square attack against PC-1 and NC-3, the NTRU attacks against PC-2 and NC-N, the estimators, the held-out guard.
// Mutation proofs on the Spark (2026-12-02), reverted before commit: A2 never rejecting (chi2.ts `rejected = false`)
// failed PC-1 and the NC-3/zero-error test; heldOutFields without its qualification check failed the guard test.
// Needs the pinned PARI/GP provider (tests/spark/riemann-pari-provider.test.mjs convention): on a host without it the first
// statement throws PROVIDER_UNAVAILABLE and this file FAILS; nothing is skipped.
import { test } from "node:test";
import assert from "node:assert/strict";

import { verifyPariProvider } from "../../lib/riemann/research/numberfield/pari-server.ts";
import { solveLinear } from "../../lib/riemann/research/zetakem/analysis.ts";
import { chiSquareAttack, chiSquareLogSf } from "../../lib/riemann/research/zetakem/chi2.ts";
import { runNc3, runPc1 } from "../../lib/riemann/research/zetakem/controls.ts";
import { dualDeltaReq, fatigueRatio, primalDeltaReq, primalQForDelta, qForFatigueRatio } from "../../lib/riemann/research/zetakem/estimators.ts";
import { cyclotomic } from "../../lib/riemann/research/zetakem/families.ts";
import { geometryOf, instanceFeatures } from "../../lib/riemann/research/zetakem/features.ts";
import { classify, fieldInvariants, maxMinResidueDegree } from "../../lib/riemann/research/zetakem/fields.ts";
import { gridFor, runField } from "../../lib/riemann/research/zetakem/instances.ts";
import { invMod, mulMod } from "../../lib/riemann/research/zetakem/poly.ts";
import { HZK_PROTOCOL } from "../../lib/riemann/research/zetakem/protocol.ts";
import { stream } from "../../lib/riemann/research/zetakem/rng.ts";
import { coefficientSigma, continuousError, ntruKey, rmsSigma, sampleError } from "../../lib/riemann/research/zetakem/samplers.ts";

await verifyPariProvider();

const spec = (fieldId, family, poly) => ({ fieldId, set: "R", family, split: "development", degree: poly.length - 1, poly, rule: "test" });
const X = (n, terms) => { const p = new Array(n + 1).fill(0); p[n] = 1; for (const [e, c] of terms) p[e] += c; return p; };

const FIELDS = {
  Qi: spec("T-Qi", "T", X(2, [[0, 1]])),
  Qz8: spec("T-Qz8", "T", X(4, [[0, 1]])),
  Qsqrtm5: spec("T-Qsqrtm5", "T", X(2, [[0, 5]])),
  cubic: spec("T-cubic", "T", X(3, [[1, -1], [0, -1]])),
  x16: spec("T-x16p1", "D1", X(16, [[0, 1]])),
  phi17: spec("T-phi17", "D2", cyclotomic(17)),
  x17: spec("T-x17mxm1", "D3", X(17, [[1, -1], [0, -1]])),
};
const INV = {};
for (const [k, s] of Object.entries(FIELDS)) INV[k] = await fieldInvariants(s);

test("field invariants on known fields: Q(i), Q(zeta_8), Q(sqrt(-5)), x^3 - x - 1", () => {
  // Q(i): d = -4, h = 1, w = 4, cyclotomic (m = 4), Galois, no proper subfield.
  assert.equal(INV.Qi.dK, "-4"); assert.equal(INV.Qi.h, "1"); assert.equal(INV.Qi.w, "4"); assert.equal(INV.Qi.cyclotomicM, 4);
  assert.equal(INV.Qi.galois, true); assert.equal(INV.Qi.subfieldCount, 0); assert.equal(INV.Qi.index, "1");
  // Q(zeta_8) = Q[x]/(x^4 + 1): d = 256, h = 1, w = 8, three quadratic subfields, kappa(V) = 1, EF_2 = 2.
  assert.equal(INV.Qz8.dK, "256"); assert.equal(INV.Qz8.h, "1"); assert.equal(INV.Qz8.w, "8"); assert.equal(INV.Qz8.cyclotomicM, 8);
  assert.equal(INV.Qz8.subfieldCount, 3); assert.equal(INV.Qz8.largestSubfieldDegree, 2);
  assert.ok(Math.abs(INV.Qz8.kappaV - 1) < 1e-12); assert.equal(INV.Qz8.expansion2, "2");
  // Q(sqrt(-5)): d = -20, h = 2 (the classic non-PID), not cyclotomic.
  assert.equal(INV.Qsqrtm5.dK, "-20"); assert.equal(INV.Qsqrtm5.h, "2"); assert.equal(INV.Qsqrtm5.cyclotomicM, 0);
  // x^3 - x - 1: d = -23, h = 1, R = log(plastic number) = 0.2811995743..., signature (1, 1), not Galois.
  assert.equal(INV.cubic.dK, "-23"); assert.equal(INV.cubic.h, "1"); assert.equal(INV.cubic.r1, 1); assert.equal(INV.cubic.r2, 1);
  assert.ok(Math.abs(INV.cubic.regulator - 0.28119957432296184) < 1e-12); assert.equal(INV.cubic.galois, false);
  assert.ok(Math.abs(INV.cubic.rootDisc - Math.pow(23, 1 / 3)) < 1e-12);
  // x^16 + 1: 2^64 discriminant, rd = 16, the Z4 values are GRH-conditional (recorded).
  assert.equal(INV.x16.dK, String(2n ** 64n)); assert.ok(Math.abs(INV.x16.rootDisc - 16) < 1e-9); assert.equal(INV.x16.grhConditional, true);
  assert.equal(INV.x17.subfieldCount, 0);
});

test("features: residue-degree screens and Z1 on Q(zeta_8) and x^16+1 match the decomposition of q", () => {
  // x^4 + 1 mod 17 splits completely (17 = 1 mod 8); mod 7 into two quadratics (7 = 7 mod 8: order 2).
  const thr = maxMinResidueDegree(INV.Qz8);
  assert.deepEqual(INV.Qz8.survey["17"], [1, 1, 1, 1]);
  assert.deepEqual(INV.Qz8.survey["7"], [2, 2]);
  assert.equal(classify(INV.Qz8.survey["17"], thr), "split");
  assert.equal(classify(INV.Qz8.survey["7"], thr), "inert"); // 2 is the largest residue degree available in Q(zeta_8)
  const f = instanceFeatures("1R", INV.Qz8, FIELDS.Qz8.poly, "compliant", 17, "split");
  assert.equal(f.z1_num_primes, 4); assert.equal(f.z1_num_deg1, 4); assert.equal(f.split_full, 1); assert.equal(f.is_cyclotomic, 1);
  assert.equal(f.has_proper_subfield, 1); assert.equal(f.root_pm1, 0); // roots of x^4+1 mod 17 have order 8
  assert.ok(Math.abs(f.log2_min_root_order - 3) < 1e-12);
  assert.equal(f.compliance_ratio, 1);
  // x^16 + 1 mod 97 (97 = 1 mod 32): 16 degree-1 primes.
  assert.deepEqual(INV.x16.survey["97"], new Array(16).fill(1));
});

test("samplers: E-coefficient moments, NTRU weights, and the measured canonical width of E-compliant is Peikert's r = 2", () => {
  const n = 16;
  const s = stream("test/sampler/coefficient");
  const geo16 = geometryOf(INV.x16);
  const vals = [];
  for (let i = 0; i < 2000; i++) vals.push(...continuousError("coefficient", geo16, s));
  const mean = vals.reduce((a, v) => a + v, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length);
  assert.ok(Math.abs(mean) < 0.05, `mean ${mean}`);
  assert.ok(Math.abs(sd / coefficientSigma("coefficient", n) - 1) < 0.02, `sd ${sd}`);
  // For x^n + 1 the compliant tweaked error has exactly the E-coefficient covariance (v2 §B).
  assert.ok(Math.abs(rmsSigma("compliant", geo16) - rmsSigma("coefficient", geo16)) < 1e-9);
  // E-compliant on Phi_17 (not spherical in coefficients): map the continuous error back through T^-1 to the
  // H-coordinates of the dual-form error and measure the Gaussian parameter r = sqrt(2 pi) * sd per coordinate.
  const geo = geometryOf(INV.phi17);
  const sc = stream("test/sampler/compliant");
  const m = geo.n;
  const sums = new Array(m).fill(0).map(() => new Array(m).fill(0));
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const c = continuousError("compliant", geo, sc);
    const z = solveLinear(geo.tweak, c);
    for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) sums[a][b] += z[a] * z[b];
  }
  const target = HZK_PROTOCOL.peikertWidth ** 2 / (2 * Math.PI);
  let maxOff = 0;
  for (let a = 0; a < m; a++) {
    const r = Math.sqrt(2 * Math.PI * sums[a][a] / N);
    assert.ok(Math.abs(r - 2) < 0.1, `coordinate ${a}: measured r = ${r}`);
    for (let b = 0; b < m; b++) if (a !== b) maxOff = Math.max(maxOff, Math.abs(sums[a][b] / N) / target);
  }
  assert.ok(maxOff < 0.1, `spherical: largest off-diagonal correlation ${maxOff}`);
  // Discrete errors are integers; NTRU compliant keys are ternary of exact weight round(2n/3), narrow round(n/3).
  assert.ok(sampleError("compliant", geo, sc).every(Number.isInteger));
  const k = ntruKey("compliant", 32, stream("test/ntru"));
  assert.equal(k.filter((v) => v !== 0).length, Math.round(64 / 3));
  assert.ok(k.every((v) => v === 0 || v === 1 || v === -1));
  assert.equal(ntruKey("narrow", 32, stream("test/ntru2")).filter((v) => v !== 0).length, Math.round(32 / 3));
});

test("PC-1: the chi-square attack distinguishes x^n + q - 1 under E-narrow (and the uniform check rejects nothing)", async () => {
  const r = await runPc1();
  assert.equal(r.pass, true, r.summary);
  for (const i of r.detail.instances) { assert.equal(i.uniformRejected, false); assert.ok(i.roots.includes(1)); }
});

test("NC-3: E-compliant Ring-LWE on x^16 + 1 and Phi_17 is not distinguished; the same attack does distinguish E-narrow on a root-1 ring", async () => {
  const records = [];
  for (const k of ["x16", "phi17"]) {
    const cells = gridFor("1R", INV[k], ["compliant"]).filter((c) => c.bin === 1).slice(0, 4);
    assert.ok(cells.length > 0);
    const r = await runField("1R", FIELDS[k], INV[k], cells);
    records.push(...r.records);
  }
  assert.ok(records.every((r) => r.labels.A2 === 0), "no E-compliant A2 success");
  assert.equal(runNc3(records).pass, true);
  // The decision rule itself: with the error forced to zero at a root, the attack must succeed.
  const q = 97, n = 16, phi = X(16, [[0, 96]]); // x^16 - 1 has the root 1 mod 97
  const s = stream("test/zero-error");
  const secret = Array.from({ length: n }, () => s.below(q));
  const a = [[]], b = [], ua = [[]], ub = [];
  for (let i = 0; i < 400; i++) {
    const ai = Array.from({ length: n }, () => s.below(q));
    a[0].push(ai); b.push(mulMod(ai, secret, phi, q));
    ua[0].push(Array.from({ length: n }, () => s.below(q))); ub.push(Array.from({ length: n }, () => s.below(q)));
  }
  const res = chiSquareAttack({ phi, q, a, b, uniformA: ua, uniformB: ub, budgetMs: 60_000 });
  assert.equal(res.success, true);
  assert.equal(res.uniformRejected, false);
});

test("PC-2 and NC-N: the subfield attack breaks overstretched x^16 + 1 NTRU; x^17 - x - 1 has no A1 attack", async () => {
  const centre = HZK_PROTOCOL.moduli.fatigueRatioBins.at(-1)[0];
  const cells = gridFor("1N", INV.x16, ["compliant"]).filter((c) => Math.abs(c.binCentre - centre) < 1e-9).slice(0, 3);
  assert.ok(cells.length > 0);
  const r = await runField("1N", FIELDS.x16, INV.x16, cells);
  assert.ok(r.records.every((x) => x.labels.A1 === 1), JSON.stringify(r.records.map((x) => x.attacks.A1)));
  const c3 = gridFor("1N", INV.x17, ["compliant"]).slice(0, 2);
  const r3 = await runField("1N", FIELDS.x17, INV.x17, c3);
  assert.ok(r3.records.every((x) => x.labels.A1 === 0 && x.attacks.A1.applicable === false));
});

test("estimators: the primal inverse, monotonicity, the fatigue point and the dual floor", () => {
  const args = { n: 32, m: 64, sigmaS: 3.2, sigmaE: 3.2 };
  for (const d of [1.02, 1.03, 1.05]) assert.ok(Math.abs(primalDeltaReq({ ...args, q: primalQForDelta(d, args) }) - d) < 1e-12);
  assert.ok(primalDeltaReq({ ...args, q: 1000 }) > primalDeltaReq({ ...args, q: 500 }));
  assert.ok(Math.abs(fatigueRatio(qForFatigueRatio(2.5, 32, 2 / 3), 32, 2 / 3) - 2.5) < 1e-12);
  // q* = 0.0058 * (2/3) * n^2.484 ~ 0.0039 * n^2.484 (DvW's 0.004 n^2.484 for ternary).
  assert.ok(Math.abs(qForFatigueRatio(1, 512, 2 / 3) / (0.004 * Math.pow(512, 2.484)) - 1) < 0.04);
  assert.equal(dualDeltaReq({ n: 16, q: 3, sigma: 10 }), 1);
  assert.ok(chiSquareLogSf(0, 10) === 0 && chiSquareLogSf(200, 10) < -80);
  // f invertible mod q: f * f^-1 = 1.
  const phi = X(16, [[0, 1]]);
  const f = ntruKey("compliant", 16, stream("test/inv"));
  const inv = invMod(f.map((v) => ((v % 97) + 97) % 97), phi, 97);
  if (inv) assert.deepEqual(mulMod(f.map((v) => ((v % 97) + 97) % 97), inv, phi, 97), [1, ...new Array(15).fill(0)]);
});

test("held-out independence (v2 §E): isomorphic pairs are found by nfisisom, distinct discriminants decide the rest, shared subfields are reported", async () => {
  const { heldOutIndependence } = await import("../../lib/riemann/research/zetakem/families.ts");
  // x^4 - 4x^3 + 6x^2 - 4x + 2 = (x - 1)^4 + 1 generates Q(zeta_8), the same field as x^4 + 1 but another polynomial.
  const a = [spec("A-shift", "H", [2, -4, 6, -4, 1]), spec("A-x4m2", "H", X(4, [[0, -2]]))];
  const b = [spec("B-z8", "D", X(4, [[0, 1]])), spec("B-cubic", "D", X(3, [[1, -1], [0, -1]]))];
  const r = await heldOutIndependence(a, b);
  assert.deepEqual(r.isomorphic, [["A-shift", "B-z8"]]);
  assert.equal(r.pairsByDiscriminant + r.pairsByNfisisom, 2); // only the equal-degree pairs are compared
  // Q(2^(1/4)) contains Q(sqrt 2), which Q(zeta_8) also contains: the shared subfield has degree 2.
  assert.equal(r.sharedSubfield["A-x4m2"], 2);
});

test("a development build can neither generate held-out families nor carry a held-out instance", async () => {
  const { heldOutFields } = await import("../../lib/riemann/research/zetakem/families.ts");
  const { assembleDataset } = await import("../../lib/riemann/research/zetakem/build.ts");
  await assert.rejects(() => heldOutFields("R", [], { purpose: "development" }), /qualification run only/);
  await assert.rejects(() => heldOutFields("R", [], undefined), /qualification run only/);
  const rec = { instanceId: "x", study: "1R", split: "heldout", family: "H2", fieldId: "R-H2-16-00", errorModel: "compliant", splitClass: "mixed", q: 97, bin: 0, binAxis: "delta_primal", stream: "s", features: {}, labels: {}, attacks: {} };
  assert.throws(() => assembleDataset("development", [rec]), /held-out/);
  assert.equal(assembleDataset("qualification", [rec]).heldOutGenerated, true);
});
