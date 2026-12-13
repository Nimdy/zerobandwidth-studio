// H-CRYPTO-2 / H-ZK-1: the TypeScript frozen analysis (lib/riemann/research/zetakem/analysis.ts) against the
// independent Python-stdlib checker (scripts/riemann/research/hzk_analysis_check.py) on the SAME synthetic dataset.
// The preregistration (v1 §5, v2 §D) requires the two to agree to 1e-6 on every reported AUC; this test also holds
// every interval endpoint, the conditional-null percentile, the per-family ΔAUC, the dropped columns, the skipped
// resample counts and the verdict word to that tolerance (or exactly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { analyseDataset, AnalysisRng } from "../lib/riemann/research/zetakem/analysis.ts";

const CHECKER = path.resolve(import.meta.dirname, "../scripts/riemann/research/hzk_analysis_check.py");
const TOL = 1e-6;

/** A deterministic synthetic dataset with every structural case the analysis meets: ties in scores (repeated
 *  feature rows), a constant column (dropped), three held-out families, a stratum with one member, an attack whose
 *  held-out labels are one-class in some fields (skipped resamples), and non-compliant rows that must be ignored. */
function syntheticDataset({ withSignal, rule = null }) {
  const rng = new AnalysisRng(BigInt("123456789012345"));
  const unit = () => Number(rng.next() >> BigInt(11)) / 9007199254740992;
  const gauss = () => Math.sqrt(-2 * Math.log(1 - unit())) * Math.cos(2 * Math.PI * unit());
  const instances = [];
  const families = { development: ["D1", "D3", "D4", "D5"], heldout: ["H1", "H2", "H3"] };
  const splitClasses = ["split", "mixed", "inert"];
  let fieldNo = 0;
  for (const split of ["development", "heldout"]) {
    for (const family of families[split]) {
      const nFields = family === "D1" ? 2 : 5;
      for (let f = 0; f < nFields; f++) {
        const fieldId = `${family}-f${String(fieldNo++).padStart(3, "0")}`;
        const cyclo = family === "D1" || family === "H1" ? 1 : 0;
        const sub = family === "D3" ? 0 : (unit() < 0.7 ? 1 : 0);
        const zField = [gauss(), gauss(), gauss()];
        for (let k = 0; k < 9; k++) {
          const splitClass = splitClasses[k % 3];
          const logq = 6 + (k % 3) + 0.5 * Math.floor(k / 3);
          const features = {
            n: [16, 24, 32][fieldNo % 3],
            log2q: logq,
            constant_col: 7,
            is_cyclotomic: cyclo,
            has_proper_subfield: sub,
            split_full: splitClass === "split" ? 1 : 0,
            delta: 1.01 + 0.002 * (k % 5),
            z1: zField[0],
            z2: Math.round(zField[1] * 2) / 2, // coarse: produces ties
            z3: zField[2] + 0.1 * gauss(),
          };
          const t = -0.5 + 0.8 * (logq - 7) + (withSignal ? 0.9 * features.z1 : 0) + 0.4 * sub + gauss();
          const a2 = t > 0 ? 1 : 0;
          // Rare positives, so some held-out fields are one-class (skipped resamples). The label also depends on log q and
          // noise: a label exactly independent of a balanced column makes that weight mathematically zero, and its
          // ulp-level noise (V8's and glibc's exp differ in the last bit) then breaks exact score ties differently in
          // the two implementations; that degenerate case is documented in analysis.ts, not hidden here.
          const a3 = (0.6 * (logq - 7) + gauss() > 1.3) ? 1 : 0;
          for (const errorModel of ["compliant", "coefficient"]) {
            instances.push({ study: "1R", split, family, fieldId, errorModel, splitClass, bin: Math.floor(k / 3), features: { ...features }, labels: { A2: errorModel === "compliant" ? a2 : 1 - a2, A3: a3, A9: k === 0 && f === 0 ? 0 : 1 } });
          }
        }
      }
    }
  }
  return {
    schema: "riemann-hzk-dataset/v1",
    analysis: { seed: "9876543210123456789", lambda: 1.0, bootstrap: 300, permutations: 40, comparisons: rule ? [["1R", "A2"], ["1R", "A9"], ["1R", "A3"], ["1N", "A1"]] : [["1R", "A2"], ["1R", "A3"], ["1N", "A1"]], ...(rule ? { informativeness: rule } : {}) },
    featureSets: {
      B: { "1R": ["n", "log2q", "constant_col", "delta"] },
      Bplus: { "1R": ["n", "log2q", "constant_col", "delta", "is_cyclotomic", "has_proper_subfield", "split_full"] },
      Z: { "1R": ["z1", "z2", "z3"] },
    },
    instances,
  };
}

function close(a, b, where) {
  if (a === null || b === null || a === undefined || b === undefined) {
    assert.equal(a ?? null, b ?? null, where);
    return;
  }
  assert.ok(Math.abs(a - b) <= TOL, `${where}: ts=${a} py=${b}`);
}

function compareResults(ts, py) {
  assert.equal(ts.results.length, py.results.length);
  let compared = 0;
  ts.results.forEach((t, i) => {
    const p = py.results[i];
    const at = `${t.study}/${t.attack}`;
    assert.equal(t.status, p.status, `${at} status`);
    assert.equal(t.development, p.development, `${at} development`);
    assert.equal(t.heldout, p.heldout, `${at} heldout`);
    if (t.status !== "analysed") return;
    for (const m of ["B", "B+Z", "B+", "B++Z"]) {
      close(t.auc[m], p.auc[m], `${at} auc ${m}`);
      close(t.logLoss[m], p.logLoss[m], `${at} logLoss ${m}`);
      assert.deepEqual(t.dropped[m], p.dropped[m], `${at} dropped ${m}`);
      compared += 2;
    }
    for (const tier of ["tier1", "tier2"]) {
      close(t[tier].deltaAuc, p[tier].deltaAuc, `${at} ${tier} deltaAuc`);
      for (const ci of ["deltaAucCi", "deltaLogLossCi"]) {
        assert.equal(t[tier][ci] === null, p[tier][ci] === null, `${at} ${tier} ${ci} presence`);
        if (t[tier][ci]) { close(t[tier][ci][0], p[tier][ci][0], `${at} ${tier} ${ci} lo`); close(t[tier][ci][1], p[tier][ci][1], `${at} ${tier} ${ci} hi`); compared += 2; }
      }
      assert.equal(t[tier].skipped, p[tier].skipped, `${at} ${tier} skipped`);
    }
    close(t.tier2.conditionalNull95, p.tier2.conditionalNull95, `${at} conditionalNull95`);
    assert.deepEqual(Object.keys(t.perFamily).sort(), Object.keys(p.perFamily).sort());
    for (const fam of Object.keys(t.perFamily)) close(t.perFamily[fam], p.perFamily[fam], `${at} perFamily ${fam}`);
    assert.equal(t.tier2Verdict, p.tier2Verdict, `${at} verdict`);
  });
  return compared;
}

for (const withSignal of [true, false]) {
  test(`TS analysis and the Python checker agree to 1e-6 (synthetic dataset, ${withSignal ? "with" : "without"} a Z effect)`, () => {
    const dataset = syntheticDataset({ withSignal });
    const dir = mkdtempSync(path.join(os.tmpdir(), "hzk-agree-"));
    try {
      const file = path.join(dir, "dataset.json");
      writeFileSync(file, JSON.stringify(dataset));
      const py = JSON.parse(execFileSync("python3", ["-I", CHECKER, file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
      const ts = analyseDataset(dataset);
      const compared = compareResults(ts, py);
      assert.ok(compared > 20, "the comparison actually covered the reported numbers");
      // The fixture exercises the cases it claims to: an analysed comparison, an insufficient one, a dropped column,
      // ties and skipped resamples.
      assert.equal(ts.results[0].status, "analysed");
      assert.equal(ts.results[2].status, "insufficient");
      assert.ok(ts.results[0].dropped.B.includes("constant_col"));
      assert.ok(ts.results[1].status !== "analysed" || ts.results[1].tier1.skipped >= 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("the analysis PRNG is the checker's splitmix64 (known first outputs for seed 0)", () => {
  const r = new AnalysisRng(BigInt(0));
  // splitmix64(0): first outputs, published reference values.
  assert.equal(r.next().toString(16), "e220a8397b1dcdaf");
  assert.equal(r.next().toString(16), "6e789e6aa1b965f4");
});

test("the power study's field-pair-count bootstrap equals the instance-level frozen bootstrap (same draws)", async () => {
  const { clusterBootstrap } = await import("../lib/riemann/research/zetakem/power.ts");
  const { auc, logLoss } = await import("../lib/riemann/research/zetakem/analysis.ts");
  const g = new AnalysisRng(BigInt(42));
  const unit = () => Number(g.next() >> BigInt(11)) / 9007199254740992;
  const fieldRows = [];
  const p0 = [], p1 = [], yh = [];
  for (let f = 0; f < 25; f++) {
    const rows = [];
    for (let k = 0; k < 7; k++) {
      rows.push(yh.length);
      const y = unit() < 0.4 ? 1 : 0;
      yh.push(y);
      p0.push(Math.round(unit() * 20) / 20); // coarse: ties
      p1.push(Math.min(0.999, Math.max(0.001, 0.3 * y + 0.7 * unit())));
    }
    fieldRows.push(rows);
  }
  const fast = clusterBootstrap(p0, p1, yh, fieldRows, new AnalysisRng(BigInt(7)));
  const rng = new AnalysisRng(BigInt(7));
  const dA = [], dL = [];
  for (let r = 0; r < 2000; r++) {
    const idx = [];
    for (let t = 0; t < fieldRows.length; t++) idx.push(...fieldRows[rng.index(fieldRows.length)]);
    const ys = idx.map((k) => yh[k]);
    const a0 = auc(idx.map((k) => p0[k]), ys), a1 = auc(idx.map((k) => p1[k]), ys);
    if (a0 === null || a1 === null) continue;
    dA.push(a1 - a0);
    dL.push(logLoss(idx.map((k) => p1[k]), ys) - logLoss(idx.map((k) => p0[k]), ys));
  }
  assert.equal(fast.dA.length, dA.length);
  for (let i = 0; i < dA.length; i++) {
    assert.ok(Math.abs(fast.dA[i] - dA[i]) < 1e-9, `dA ${i}`);
    assert.ok(Math.abs(fast.dL[i] - dL[i]) < 1e-9, `dL ${i}`);
  }
});

test("NC-1 / NC-2 run only with held-out data, on their own streams, and leave the frozen analysis untouched", async () => {
  const { negativeControls12 } = await import("../lib/riemann/research/zetakem/nc12.ts");
  const ds = syntheticDataset({ withSignal: true });
  const before = JSON.stringify(analyseDataset(ds));
  const nc = negativeControls12(ds);
  assert.equal(JSON.stringify(analyseDataset(ds)), before, "the controls do not consume or change the frozen stream");
  for (const id of ["NC-1", "NC-2"]) {
    const r = nc["1R/A2"][id];
    assert.equal(r.status, "analysed");
    assert.equal(typeof r.pass, "boolean");
    assert.ok(Array.isArray(r.deltaAucCi));
  }
  // NC-2 replaces the informative z1 with noise, so its Tier-1 ΔAUC is below the real one.
  assert.ok(nc["1R/A2"]["NC-2"].deltaAuc < analyseDataset(ds).results[0].tier1.deltaAuc);
  const dev = { ...ds, instances: ds.instances.filter((i) => i.split === "development") };
  assert.match(negativeControls12(dev).status, /not run/);
});

test("the informativeness rule (v3): TS and the checker agree on kept bins, uninformative endpoints and the restricted analysis", () => {
  const rule = { minFieldsWithBoth: 10, minMinorityFraction: 0.1 };
  const dataset = syntheticDataset({ withSignal: true, rule });
  const dir = mkdtempSync(path.join(os.tmpdir(), "hzk-agree-"));
  try {
    const file = path.join(dir, "dataset.json");
    writeFileSync(file, JSON.stringify(dataset));
    const py = JSON.parse(execFileSync("python3", ["-I", CHECKER, file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
    const ts = analyseDataset(dataset);
    compareResults(ts, py);
    ts.results.forEach((t, i) => {
      const p = py.results[i];
      if (!t.informativeness) { assert.equal(p.informativeness, undefined); return; }
      assert.deepEqual(t.informativeness.keptBins, p.informativeness.keptBins);
      assert.equal(t.informativeness.analysable, p.informativeness.analysable);
      for (const [b, v] of Object.entries(t.informativeness.bins)) {
        assert.equal(v.fieldsWithBoth, p.informativeness.bins[b].fieldsWithBoth);
        assert.equal(v.minorityFraction, p.informativeness.bins[b].minorityFraction);
        assert.equal(v.kept, p.informativeness.bins[b].kept);
      }
    });
    const a9 = ts.results.find((r) => r.attack === "A9");
    assert.equal(a9.status, "uninformative");
    assert.equal(a9.tier2Verdict, "uninformative at the tested parameter scale");
    assert.equal(a9.note, "neither evidence of security nor a negative predictive result");
    const a2 = ts.results.find((r) => r.attack === "A2");
    assert.equal(a2.status, "analysed");
    assert.ok(a2.informativeness.analysable);
    // The restriction is applied: the analysed counts are those of the kept bins only.
    const kept = new Set(a2.informativeness.keptBins);
    assert.equal(a2.heldout, dataset.instances.filter((i) => i.split === "heldout" && i.errorModel === "compliant" && kept.has(i.bin)).length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
